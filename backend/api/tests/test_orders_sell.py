"""Tests HTTP de POST /api/v1/orders/sell (US6.2).

El PIN i l'usuari verificat ja es proven a test_require_pin.py: aquí se
substitueix require_pin i es comprova el contracte de l'endpoint. L'import,
la comissió i l'actualització de la posició es fan a la funció sell_asset de
Postgres, que la CI no pot executar (vegeu test_sell_asset_migration.py).
"""

from decimal import Decimal

import pytest
from fastapi import HTTPException
from supabase import PostgrestAPIError

import main
from api import deps
from api.orders import (
    AMOUNT_DECIMALS_ERROR,
    ASSET_NOT_FOUND_ERROR,
    IDEMPOTENCY_KEY_ERROR,
    IDEMPOTENCY_KEY_REUSED_ERROR,
    INSUFFICIENT_UNITS_ERROR,
    INVALID_UNITS_ERROR,
    MIN_AMOUNT_ERROR,
    SELL_ERROR,
    UNITS_DECIMALS_ERROR,
)

ENDPOINT = "/api/v1/orders/sell"

SUBJECT = "11111111-2222-3333-4444-555555555555"

ORDER_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"

# Clau d'idempotència de la petició (US6.6)
KEY = "0b9f6c1e-3c1d-4a8e-9a57-2f1d6f0c1a2b"
KEY_HEADER = {"Idempotency-Key": KEY}

SELL_RESULT = {
    "order_id": ORDER_ID,
    "status": "executada",
    "replayed": False,
    "price": "212.400000",
    "balance": "10211.40",
    "order_units": "1",
    "units": "1",
    "avg_price": "214.400000",
    "amount": "212.40",
    "commission": "1.00",
    "net": "211.40",
}


@pytest.fixture
def pin_ok():
    """L'usuari del token està verificat i ha enviat el PIN correcte."""
    main.app.dependency_overrides[deps.require_pin] = lambda: {"sub": SUBJECT}
    # La clau d'idempotència es comprova després de la verificació (US6.6)
    main.app.dependency_overrides[deps.require_verified_user] = lambda: {"sub": SUBJECT}
    yield
    main.app.dependency_overrides.clear()


def test_sell_requires_token(client):
    response = client.post(
        ENDPOINT, headers=KEY_HEADER, json={"asset_id": 1, "units": 1}
    )

    assert response.status_code == 401


def test_sell_endpoint_requires_pin(client, make_token, fake_admin):
    """Si require_pin rebutja la petició, la venda no s'executa.

    require_pin ja inclou require_verified_user; el seu comportament es prova
    a test_require_pin.py.
    """

    def _wrong_pin():
        raise HTTPException(status_code=403, detail="PIN incorrecte")

    main.app.dependency_overrides[deps.require_pin] = _wrong_pin
    main.app.dependency_overrides[deps.require_verified_user] = lambda: {"sub": SUBJECT}
    admin = fake_admin(rows=SELL_RESULT)

    response = client.post(
        ENDPOINT,
        headers={"Authorization": f"Bearer {make_token(sub=SUBJECT)}", **KEY_HEADER},
        json={"asset_id": 1, "units": 1},
    )

    assert response.status_code == 403
    assert response.json()["detail"] == "PIN incorrecte"
    assert admin.rpc_call is None


def test_sell_returns_result(client, pin_ok, fake_admin):
    fake_admin(rows=SELL_RESULT)

    response = client.post(
        ENDPOINT, headers=KEY_HEADER, json={"asset_id": 1, "units": 1}
    )

    assert response.status_code == 201
    body = response.json()
    assert body.pop("order_id") == ORDER_ID
    assert body.pop("status") == "executada"
    assert body.pop("replayed") is False
    # Les unitats arriben com a text (US14.1); la resta, com a número
    assert body.pop("order_units") == "1"
    assert body.pop("units") == "1"
    text_fields = ("order_id", "status", "replayed", "order_units", "units")
    assert {k: Decimal(str(v)) for k, v in body.items()} == {
        k: Decimal(v) for k, v in SELL_RESULT.items() if k not in text_fields
    }


def test_sell_all_units_returns_zero_units(client, pin_ok, fake_admin):
    """Si es ven tota la posició, sell_asset l'esborra i retorna 0 unitats."""
    fake_admin(rows={**SELL_RESULT, "units": "0"})

    response = client.post(
        ENDPOINT, headers=KEY_HEADER, json={"asset_id": 1, "units": 2}
    )

    assert response.status_code == 201
    assert response.json()["units"] == "0"


def test_sell_uses_token_subject(client, pin_ok, fake_admin):
    """L'usuari surt del token, mai del cos de la petició."""
    admin = fake_admin(rows=SELL_RESULT)

    client.post(
        ENDPOINT,
        headers=KEY_HEADER,
        json={"asset_id": 7, "units": 3, "user_id": "someone-else"},
    )

    assert admin.rpc_call == (
        "sell_asset",
        {
            "p_user_id": SUBJECT,
            "p_asset_id": 7,
            "p_units": "3",
            "p_amount": None,
            "p_idempotency_key": KEY,
        },
    )


@pytest.mark.parametrize("units", [0, -1, "abc", None])
def test_sell_rejects_invalid_units(client, pin_ok, fake_admin, units):
    admin = fake_admin(rows=SELL_RESULT)

    response = client.post(
        ENDPOINT, headers=KEY_HEADER, json={"asset_id": 1, "units": units}
    )

    assert response.status_code == 422
    assert admin.rpc_call is None


@pytest.mark.parametrize("asset_id", [0, -1, None])
def test_sell_rejects_invalid_asset_id(client, pin_ok, fake_admin, asset_id):
    admin = fake_admin(rows=SELL_RESULT)

    response = client.post(
        ENDPOINT, headers=KEY_HEADER, json={"asset_id": asset_id, "units": 1}
    )

    assert response.status_code == 422
    assert admin.rpc_call is None


@pytest.mark.parametrize(
    ("code", "status", "detail"),
    [
        ("P0005", 422, INSUFFICIENT_UNITS_ERROR),
        ("P0004", 404, ASSET_NOT_FOUND_ERROR),
        ("22023", 422, INVALID_UNITS_ERROR),
        ("P0009", 422, MIN_AMOUNT_ERROR),
        ("P0002", 500, SELL_ERROR),
        (None, 500, SELL_ERROR),
    ],
)
def test_sell_maps_database_errors(client, pin_ok, fake_admin, code, status, detail):
    fake_admin(error=PostgrestAPIError({"code": code, "message": "boom"}))

    response = client.post(
        ENDPOINT, headers=KEY_HEADER, json={"asset_id": 1, "units": 1}
    )

    assert response.status_code == status
    assert response.json()["detail"] == detail


@pytest.mark.parametrize(
    "headers",
    [{}, {"Idempotency-Key": "not-a-uuid"}, {"Idempotency-Key": ""}],
    ids=["missing", "not-a-uuid", "empty"],
)
def test_sell_requires_idempotency_key(client, pin_ok, fake_admin, headers):
    """Sense una clau UUID no s'executa la venda (US6.6)."""
    admin = fake_admin(rows=SELL_RESULT)

    response = client.post(ENDPOINT, headers=headers, json={"asset_id": 1, "units": 1})

    assert response.status_code == 400
    assert response.json()["detail"] == IDEMPOTENCY_KEY_ERROR
    assert admin.rpc_call is None


def test_sell_key_used_for_another_order_returns_409(client, pin_ok, fake_admin):
    fake_admin(error=PostgrestAPIError({"code": "P0006", "message": "boom"}))

    response = client.post(
        ENDPOINT, headers=KEY_HEADER, json={"asset_id": 1, "units": 1}
    )

    assert response.status_code == 409
    assert response.json()["detail"] == IDEMPOTENCY_KEY_REUSED_ERROR


def test_sell_pending_or_repeated_order_keeps_status(client, pin_ok, fake_admin):
    """Una ordre pendent i una repetició també són 201, amb status i replayed."""
    fake_admin(
        rows={**SELL_RESULT, "status": "pendent", "replayed": True, "avg_price": None}
    )

    response = client.post(
        ENDPOINT, headers=KEY_HEADER, json={"asset_id": 1, "units": 1}
    )

    assert response.status_code == 201
    body = response.json()
    assert body["status"] == "pendent"
    assert body["replayed"] is True
    assert body["avg_price"] is None


# --- Fraccions i ordres per import (US14.1) ---


def test_sell_sends_fractional_units_as_text(client, pin_ok, fake_admin):
    admin = fake_admin(
        rows={**SELL_RESULT, "order_units": "0.00000001", "units": "0.00000001"}
    )

    response = client.post(
        ENDPOINT, headers=KEY_HEADER, json={"asset_id": 7, "units": "0.00000001"}
    )

    assert admin.rpc_call[1]["p_units"] == "0.00000001"
    assert admin.rpc_call[1]["p_amount"] is None
    # Com a Decimal, FastAPI l'escriuria com el float 1e-08
    assert response.json()["order_units"] == "0.00000001"


def test_sell_by_amount_sends_amount_as_text(client, pin_ok, fake_admin):
    admin = fake_admin(rows=SELL_RESULT)

    response = client.post(
        ENDPOINT, headers=KEY_HEADER, json={"asset_id": 7, "amount": "50.5"}
    )

    assert response.status_code == 201
    assert admin.rpc_call[1]["p_units"] is None
    assert admin.rpc_call[1]["p_amount"] == "50.5"


@pytest.mark.parametrize(
    ("payload", "detail"),
    [
        ({"units": "1.123456789"}, UNITS_DECIMALS_ERROR),
        ({"units": "0"}, INVALID_UNITS_ERROR),
        ({"amount": "0.99"}, MIN_AMOUNT_ERROR),
        ({"amount": "-5"}, MIN_AMOUNT_ERROR),
        ({"amount": "10.001"}, AMOUNT_DECIMALS_ERROR),
        # Tots dos o cap: error del client, amb el 422 de Pydantic
        ({"units": "1", "amount": "50"}, None),
        ({}, None),
    ],
    ids=[
        "9-decimals",
        "zero-units",
        "below-1-euro",
        "negative-amount",
        "3-decimals",
        "both",
        "neither",
    ],
)
def test_sell_rejects_invalid_order_size(client, pin_ok, fake_admin, payload, detail):
    admin = fake_admin(rows=SELL_RESULT)

    response = client.post(
        ENDPOINT, headers=KEY_HEADER, json={"asset_id": 1, **payload}
    )

    assert response.status_code == 422
    if detail is not None:
        assert response.json()["detail"] == detail
    assert admin.rpc_call is None


def test_sell_accepts_trailing_zeros_beyond_the_limit(client, pin_ok, fake_admin):
    """1.000000000 té 9 xifres decimals però cap de significativa."""
    admin = fake_admin(rows=SELL_RESULT)

    response = client.post(
        ENDPOINT, headers=KEY_HEADER, json={"asset_id": 1, "units": "1.000000000"}
    )

    assert response.status_code == 201
    assert admin.rpc_call is not None
