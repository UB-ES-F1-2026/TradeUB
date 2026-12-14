"""Tests HTTP de la targeta simulada, /api/v1/card (US20.1, #300).

L'arrodoniment, el saldo, la inversió i la idempotència es calculen a Postgres
i es proven a supabase/tests/cards.test.sql. Aquí es comprova el contracte dels
endpoints: qui hi pot entrar, què arriba a Supabase i els errors.
"""

from types import SimpleNamespace

import pytest
from fastapi import Depends
from supabase import PostgrestAPIError

import main
from api import deps
from api.card import (
    ACTIVATE_ERROR,
    AMOUNT_ERROR,
    CARD_ERROR,
    CARD_NOT_ACTIVE_ERROR,
    INSUFFICIENT_BALANCE_ERROR,
    MERCHANT_ERROR,
    PAYMENT_ERROR,
)
from api.orders import (
    ASSET_NOT_FOUND_ERROR,
    IDEMPOTENCY_KEY_ERROR,
    IDEMPOTENCY_KEY_REUSED_ERROR,
)

CARD = "/api/v1/card"
PAYMENTS = "/api/v1/card/payments"
SUBJECT = "11111111-2222-3333-4444-555555555555"
KEY = "0b9f6c1e-3c1d-4a8e-9a57-2f1d6f0c1a2b"
ORDER_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"
AAPL = {"id": 1, "ticker": "AAPL", "name": "Apple"}

# Resposta de pay_with_card: els imports arriben com a text
PAYMENT = {
    "payment_id": "99999999-bbbb-4ccc-8ddd-eeeeeeeeeeee",
    "replayed": False,
    "merchant": "Cafè",
    "amount": "2.40",
    "round_up": "0.60",
    "round_up_pending": "0.60",
    "balance": "97.60",
    "investment": None,
}


class FakeSupabase:
    """Client de Supabase amb una resposta per taula o funció.

    Guarda cada crida. Una resposta que és una excepció es llança.
    """

    def __init__(self, responses):
        self.responses = responses
        self.calls = []

    def __getattr__(self, method):
        def record(*args, **kwargs):
            self.calls.append((method, *args, *kwargs.values()))
            if method in ("table", "rpc"):
                self._target = args[0]
            return self

        return record

    def execute(self):
        data = self.responses[self._target]
        if isinstance(data, Exception):
            raise data
        return SimpleNamespace(data=data)


@pytest.fixture
def supabase():
    """Usuari verificat (amb el token real) i els dos clients substituïts."""

    def install(**responses):
        fake = FakeSupabase(responses)
        main.app.dependency_overrides[deps.require_verified_user] = (
            lambda user=Depends(deps.get_current_user): user
        )
        main.app.dependency_overrides[deps.get_user_client] = lambda: fake
        main.app.dependency_overrides[deps.get_admin_client] = lambda: fake
        return fake

    yield install
    main.app.dependency_overrides.clear()


@pytest.fixture
def auth(make_token):
    return {"Authorization": f"Bearer {make_token(sub=SUBJECT)}"}


def database_error(code="XX000"):
    return PostgrestAPIError({"code": code, "message": "boom"})


def pay(client, auth, key=KEY, **body):
    headers = {**auth, "Idempotency-Key": key} if key else auth
    return client.post(
        PAYMENTS, headers=headers, json={"merchant": "Cafè", "amount": "2.40", **body}
    )


# --- Accés ---


@pytest.mark.parametrize(
    ("method", "endpoint", "body"),
    [
        ("GET", CARD, None),
        ("PUT", CARD, {"ticker": "AAPL"}),
        ("POST", PAYMENTS, {"merchant": "Cafè", "amount": "2.40"}),
    ],
)
def test_requires_session_and_verified_user(
    client, auth, fake_profile, method, endpoint, body
):
    assert client.request(method, endpoint, json=body).status_code == 401

    fake_profile(rows=[])
    response = client.request(method, endpoint, headers=auth, json=body)
    assert response.status_code == 403


# --- Activar i llegir la targeta (C1) ---


def test_get_card_returns_asset_and_pending(client, auth, supabase):
    fake = supabase(cards=[{"round_up_pending": 0.6, "assets": AAPL}])

    response = client.get(CARD, headers=auth)

    assert response.status_code == 200
    assert response.json() == {"asset": AAPL, "round_up_pending": 0.6}
    assert ("eq", "user_id", SUBJECT) in fake.calls


def test_get_card_not_activated(client, auth, supabase):
    supabase(cards=[])

    response = client.get(CARD, headers=auth)

    assert response.status_code == 200
    assert response.json() == {"asset": None, "round_up_pending": 0}


def test_put_card_saves_only_the_asset(client, auth, supabase):
    """Sense round_up_pending a l'upsert, canviar d'actiu no perd l'acumulat."""
    fake = supabase(assets=[AAPL], cards=[{"round_up_pending": 0.6}])

    response = client.put(CARD, headers=auth, json={"ticker": " aapl "})

    assert response.status_code == 200
    assert response.json() == {"asset": AAPL, "round_up_pending": 0.6}
    assert ("eq", "ticker", "AAPL") in fake.calls
    assert (
        "upsert",
        {"user_id": SUBJECT, "asset_id": AAPL["id"]},
        "user_id",
    ) in fake.calls


def test_put_card_unknown_asset_returns_404(client, auth, supabase):
    fake = supabase(assets=[])

    response = client.put(CARD, headers=auth, json={"ticker": "NOPE"})

    assert response.status_code == 404
    assert response.json()["detail"] == ASSET_NOT_FOUND_ERROR
    assert ("table", "cards") not in fake.calls


def test_card_database_errors_return_500(client, auth, supabase):
    supabase(assets=[AAPL], cards=database_error())

    read = client.get(CARD, headers=auth)
    saved = client.put(CARD, headers=auth, json={"ticker": "AAPL"})

    assert (read.status_code, read.json()["detail"]) == (500, CARD_ERROR)
    assert (saved.status_code, saved.json()["detail"]) == (500, ACTIVATE_ERROR)


# --- Pagament i inversió (C2, C3) ---


def test_payment_calls_the_function_with_the_token_subject(client, auth, supabase):
    fake = supabase(pay_with_card=PAYMENT)

    response = pay(client, auth, merchant="  Cafè ")

    assert response.status_code == 201
    assert response.json() == {
        **PAYMENT,
        "amount": 2.4,
        "round_up": 0.6,
        "round_up_pending": 0.6,
        "balance": 97.6,
    }
    assert fake.calls == [
        (
            "rpc",
            "pay_with_card",
            {
                "p_user_id": SUBJECT,
                "p_merchant": "Cafè",
                "p_amount": "2.40",
                "p_idempotency_key": KEY,
            },
        )
    ]


def test_payment_returns_the_investment(client, auth, supabase):
    investment = {"order_id": ORDER_ID, "status": "pendent", "amount": "1.35"}
    supabase(pay_with_card={**PAYMENT, "investment": investment})

    response = pay(client, auth)

    assert response.json()["investment"] == {**investment, "amount": 1.35}


def test_payment_requires_idempotency_key(client, auth, supabase):
    fake = supabase()

    response = pay(client, auth, key=None)

    assert response.status_code == 400
    assert response.json()["detail"] == IDEMPOTENCY_KEY_ERROR
    assert fake.calls == []


@pytest.mark.parametrize(
    ("body", "detail"),
    [
        ({"merchant": "   "}, MERCHANT_ERROR),
        ({"amount": "0"}, AMOUNT_ERROR),
        ({"amount": "-1"}, AMOUNT_ERROR),
        # 422 de Pydantic, sense missatge propi
        ({"merchant": "a" * 81}, None),
        ({"amount": "1.234"}, None),
        ({"amount": "NaN"}, None),
        ({"amount": "1000000000000"}, None),
    ],
)
def test_invalid_payment_returns_422(client, auth, supabase, body, detail):
    fake = supabase()

    response = pay(client, auth, **body)

    assert response.status_code == 422
    if detail:
        assert response.json()["detail"] == detail
    assert fake.calls == []


@pytest.mark.parametrize(
    ("code", "status_code", "detail"),
    [
        ("P0003", 422, INSUFFICIENT_BALANCE_ERROR),
        ("P0010", 422, CARD_NOT_ACTIVE_ERROR),
        ("P0006", 409, IDEMPOTENCY_KEY_REUSED_ERROR),
        ("XX000", 500, PAYMENT_ERROR),
    ],
)
def test_payment_database_errors(client, auth, supabase, code, status_code, detail):
    supabase(pay_with_card=database_error(code))

    response = pay(client, auth)

    assert response.status_code == status_code
    assert response.json()["detail"] == detail
