"""Tests de GET /api/v1/account/realized-pnl (US8.8)."""

from types import SimpleNamespace

import pytest
from fastapi import Depends
from supabase import PostgrestAPIError

import main
from api import deps
from api.account import REALIZED_PNL_ERROR

ENDPOINT = "/api/v1/account/realized-pnl"
SUBJECT = "11111111-2222-3333-4444-555555555555"


class FakeOrdersClient:
    def __init__(self, rows=None, error=None, position_rows=None):
        self.rows = rows or []
        self.position_rows = position_rows or []
        self.error = error
        self.calls = []
        self.current_table = None

    def table(self, name):
        self.calls.append(("table", name))
        self.current_table = name
        return self

    def select(self, columns):
        self.calls.append(("select", columns))
        return self

    def eq(self, column, value):
        self.calls.append(("eq", column, value))
        return self

    def execute(self):
        if self.error is not None:
            raise self.error
        rows = self.position_rows if self.current_table == "positions" else self.rows
        return SimpleNamespace(data=rows)


@pytest.fixture
def fake_orders():
    def install(rows=None, error=None, position_rows=None):
        fake = FakeOrdersClient(rows, error, position_rows)
        main.app.dependency_overrides[deps.require_verified_user] = (
            lambda user=Depends(deps.get_current_user): user
        )
        main.app.dependency_overrides[deps.get_user_client] = lambda: fake
        return fake

    yield install
    main.app.dependency_overrides.clear()


def get(client, make_token):
    return client.get(
        ENDPOINT, headers={"Authorization": f"Bearer {make_token(sub=SUBJECT)}"}
    )


def test_unverified_user_returns_403(client, make_token, fake_profile):
    fake_profile(rows=[])
    assert get(client, make_token).status_code == 403


def test_sums_each_sale_after_rounding_without_reading_positions(
    client, make_token, fake_orders
):
    fake = fake_orders(
        rows=[
            {"total": "121.005", "avg_price_at_execution": "100.00", "units": "1"},
            {"total": "98.994", "avg_price_at_execution": "100.00", "units": "1"},
        ]
    )

    response = get(client, make_token)

    assert response.status_code == 200
    assert response.json() == {"realized_pnl": "20.00", "sales": 2}
    assert all(call[1] != "positions" for call in fake.calls if call[0] == "table")


def test_rebuy_does_not_change_saved_sale_result(client, make_token, fake_orders):
    """El resultat depèn de l'avg_price desat a la venda, no de la posició actual."""
    fake = fake_orders(
        rows=[
            {"total": "121.00", "avg_price_at_execution": "100.00", "units": "1"},
        ],
        position_rows=[{"avg_price": "999.00", "units": "1"}],
    )

    response = get(client, make_token)

    assert response.json() == {"realized_pnl": "21.00", "sales": 1}
    assert all(call[1] != "positions" for call in fake.calls if call[0] == "table")


def test_postgrest_error_returns_500(client, make_token, fake_orders):
    fake_orders(error=PostgrestAPIError({"message": "boom", "code": "42501"}))

    response = get(client, make_token)

    assert response.status_code == 500
    assert response.json()["detail"] == REALIZED_PNL_ERROR
