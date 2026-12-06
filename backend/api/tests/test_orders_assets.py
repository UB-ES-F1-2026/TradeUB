"""Tests de GET /api/v1/orders/assets (US7.2)."""

from types import SimpleNamespace

from fastapi import Depends
from supabase import PostgrestAPIError

import main
from api import deps

ENDPOINT = "/api/v1/orders/assets"
SUBJECT = "11111111-2222-3333-4444-555555555555"


class FakeOrdersClient:
    def __init__(self, rows=None, error=None):
        self.rows = rows or []
        self.error = error
        self.calls = []

    def table(self, name):
        self.calls.append(("table", name))
        return self

    def __getattr__(self, method):
        def record(*args, **kwargs):
            self.calls.append((method, *args, *kwargs.values()))
            return self

        return record

    def execute(self):
        if self.error:
            raise self.error
        return SimpleNamespace(data=self.rows)


def install_fake(client, rows=None, error=None):
    fake = FakeOrdersClient(rows, error)
    main.app.dependency_overrides[deps.require_verified_user] = (
        lambda user=Depends(deps.get_current_user): user
    )
    main.app.dependency_overrides[deps.get_user_client] = lambda: fake
    return fake


def get(client, make_token):
    token = make_token(sub=SUBJECT)
    return client.get(ENDPOINT, headers={"Authorization": f"Bearer {token}"})


def teardown_function():
    main.app.dependency_overrides.clear()


def test_returns_unique_order_assets_sorted_by_name(client, make_token):
    fake = install_fake(
        client,
        [
            {"asset_id": 2, "assets": {"id": 2, "ticker": "MSFT", "name": "Microsoft"}},
            {"asset_id": 1, "assets": {"id": 1, "ticker": "AAPL", "name": "Apple"}},
            {"asset_id": 1, "assets": {"id": 1, "ticker": "AAPL", "name": "Apple"}},
        ],
    )

    response = get(client, make_token)

    assert response.status_code == 200
    assert response.json() == [
        {"asset_id": 1, "ticker": "AAPL", "name": "Apple"},
        {"asset_id": 2, "ticker": "MSFT", "name": "Microsoft"},
    ]
    assert ("eq", "user_id", SUBJECT) in fake.calls


def test_postgrest_error_returns_500(client, make_token):
    install_fake(
        client,
        error=PostgrestAPIError(
            {"message": "boom", "code": "42501", "hint": None, "details": None}
        ),
    )

    response = get(client, make_token)

    assert response.status_code == 500
