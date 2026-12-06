"""Tests HTTP de GET /api/v1/orders/{order_id} (US6.5).

La validació del token ja es prova a test_users_me.py i la de
require_verified_user a test_identity_verification.py; aquí es comprova que
l'endpoint està protegit, la consulta que arriba a PostgREST i el cos. La RLS
d'orders es prova a test_orders_migration.py.
"""

from types import SimpleNamespace

import pytest
from fastapi import Depends
from supabase import PostgrestAPIError

import main
from api import deps
from api.orders import ORDER_DETAIL_COLUMNS, ORDER_ERROR, ORDER_NOT_FOUND_ERROR

SUBJECT = "11111111-2222-3333-4444-555555555555"
ORDER_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"
ENDPOINT = f"/api/v1/orders/{ORDER_ID}"

ORDER_ROW = {
    "id": ORDER_ID,
    "side": "compra",
    "status": "executada",
    "units": 3,
    "price": 212.4,
    "amount": 637.2,
    "commission": 1,
    "total": 638.2,
    "avg_price_at_execution": None,
    "created_at": "2026-11-25T10:00:00+00:00",
    "executed_at": "2026-11-25T10:00:00+00:00",
    "assets": {"id": 7, "name": "Apple", "ticker": "AAPL"},
    "cash_movements": {"balance_after": 9361.8},
}


class FakeOrdersClient:
    """Doble de table().select().eq().eq().execute() amb el client de l'usuari.

    Guarda cada crida per comprovar-la; no filtra les files.
    """

    def __init__(self, rows, error):
        self.rows = rows
        self.error = error
        self.calls = []

    def table(self, name):
        self.calls.append(("table", name))
        return self

    def __getattr__(self, method):
        def record(*args):
            self.calls.append((method, *args))
            return self

        return record

    def execute(self):
        if self.error is not None:
            raise self.error
        return SimpleNamespace(data=self.rows)


@pytest.fixture
def fake_orders():
    """Usuari verificat i la taula orders substituïda per un doble."""

    def install(rows=None, error=None):
        fake = FakeOrdersClient(rows or [], error)
        main.app.dependency_overrides[deps.require_verified_user] = (
            lambda user=Depends(deps.get_current_user): user
        )
        main.app.dependency_overrides[deps.get_user_client] = lambda: fake
        return fake

    yield install
    main.app.dependency_overrides.clear()


def get(client, make_token, endpoint=ENDPOINT):
    token = make_token(sub=SUBJECT)
    return client.get(endpoint, headers={"Authorization": f"Bearer {token}"})


def test_missing_header_returns_401(client):
    response = client.get(ENDPOINT)

    assert response.status_code == 401


def test_unverified_user_returns_403(client, make_token, fake_profile):
    """Sense DNI verificat ni termes acceptats no es consulta el detall."""
    fake_profile(rows=[])

    response = get(client, make_token)

    assert response.status_code == 403


def test_returns_saved_order_detail(client, make_token, fake_orders):
    """Tot surt de la fila desada, amb l'actiu i el saldo del moviment."""
    fake_orders(rows=[ORDER_ROW])

    response = get(client, make_token)

    assert response.status_code == 200
    assert response.json() == {
        "id": ORDER_ID,
        "side": "compra",
        "status": "executada",
        "asset": {"id": 7, "name": "Apple", "ticker": "AAPL"},
        "units": "3",
        "price": 212.4,
        "amount": 637.2,
        "commission": 1,
        "total": 638.2,
        "realized_pnl": None,
        "created_at": "2026-11-25T10:00:00+00:00",
        "executed_at": "2026-11-25T10:00:00+00:00",
        "balance_after": 9361.8,
        "estimated_price": None,
        "estimated_total": None,
        "rejection_reason": None,
    }


def test_query_filters_by_order_and_token_subject(client, make_token, fake_orders):
    """Una sola consulta amb embeds, filtrada per l'id i pel sub del token."""
    fake = fake_orders(rows=[ORDER_ROW])

    get(client, make_token)

    assert fake.calls == [
        ("table", "orders"),
        ("select", ORDER_DETAIL_COLUMNS),
        ("eq", "id", ORDER_ID),
        ("eq", "user_id", SUBJECT),
    ]
    assert "assets(id, name, ticker)" in ORDER_DETAIL_COLUMNS
    assert "cash_movements(balance_after)" in ORDER_DETAIL_COLUMNS


def test_missing_or_foreign_order_returns_404(client, make_token, fake_orders):
    """La RLS i el filtre per user_id fan que l'ordre d'un altre no arribi."""
    fake_orders(rows=[])

    response = get(client, make_token)

    assert response.status_code == 404
    assert response.json()["detail"] == ORDER_NOT_FOUND_ERROR


def test_invalid_uuid_returns_422(client, make_token, fake_orders):
    fake = fake_orders(rows=[ORDER_ROW])

    response = get(client, make_token, endpoint="/api/v1/orders/no-es-un-uuid")

    assert response.status_code == 422
    assert fake.calls == []


def test_postgrest_error_returns_500(client, make_token, fake_orders):
    fake_orders(
        error=PostgrestAPIError(
            {"message": "boom", "code": "42501", "hint": None, "details": None}
        )
    )

    response = get(client, make_token)

    assert response.status_code == 500
    assert response.json()["detail"] == ORDER_ERROR


def test_sale_detail_returns_realized_pnl(client, make_token, fake_orders):
    sale = {
        **ORDER_ROW,
        "side": "venda",
        "total": "121.00",
        "units": "1",
        "avg_price_at_execution": "100.004",
    }
    fake_orders(rows=[sale])

    response = get(client, make_token)

    assert response.status_code == 200
    assert response.json()["realized_pnl"] == "21.00"


def test_pending_sale_detail_has_no_realized_pnl(client, make_token, fake_orders):
    pending_sale = {
        **ORDER_ROW,
        "side": "venda",
        "status": "pendent",
        "avg_price_at_execution": "100.004",
    }
    fake_orders(rows=[pending_sale])

    response = get(client, make_token)

    assert response.status_code == 200
    assert response.json()["realized_pnl"] is None


def test_pending_order_has_estimates_and_no_execution(client, make_token, fake_orders):
    """Una ordre pendent (US6.6) no té preu, imports, execució ni saldo, i porta
    els estimats del moment de crear-la."""
    pending = {
        **ORDER_ROW,
        "status": "pendent",
        "price": None,
        "amount": None,
        "commission": None,
        "total": None,
        "executed_at": None,
        "estimated_price": 212.4,
        "estimated_total": 638.2,
        "cash_movements": None,
    }
    fake_orders(rows=[pending])

    body = get(client, make_token).json()

    assert body["status"] == "pendent"
    assert body["price"] is None
    assert body["total"] is None
    assert body["executed_at"] is None
    assert body["balance_after"] is None
    assert body["estimated_price"] == 212.4
    assert body["estimated_total"] == 638.2


def test_rejected_order_has_the_reason(client, make_token, fake_orders):
    reason = "Saldo insuficient en el moment de l'execució."
    rejected = {
        **ORDER_ROW,
        "status": "rebutjada",
        "price": None,
        "total": None,
        "executed_at": None,
        "cash_movements": None,
        "rejection_reason": reason,
    }
    fake_orders(rows=[rejected])

    body = get(client, make_token).json()

    assert body["status"] == "rebutjada"
    assert body["rejection_reason"] == reason


def test_fractional_units_are_exact_text(client, make_token, fake_orders):
    """Les unitats arriben com a text sense zeros sobrants (US14.1)."""
    fake_orders(rows=[{**ORDER_ROW, "units": 0.00000001}])

    assert get(client, make_token).json()["units"] == "0.00000001"
