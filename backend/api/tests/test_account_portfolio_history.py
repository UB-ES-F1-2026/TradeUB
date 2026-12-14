"""Tests de GET /api/v1/account/portfolio-history (US8.6)."""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest
from fastapi import Depends
from supabase import PostgrestAPIError

import main
from api import deps

ENDPOINT = "/api/v1/account/portfolio-history"

POSTGREST_ERROR = PostgrestAPIError(
    {"message": "permission denied", "code": "42501", "hint": None, "details": None}
)


class FakePortfolioClient:
    def __init__(self, points=None, error=None):
        self.points = points or []
        self.error = error
        self.rpc_call = None
        self.range_calls = []
        self.order_calls = []
        self.current_range = None

    def rpc(self, name, params):
        self.rpc_call = (name, params)
        self.current_range = None
        return self

    def order(self, column, desc=False):
        self.order_calls.append((column, desc))
        return self

    def range(self, start, end):
        self.current_range = (start, end)
        self.range_calls.append(self.current_range)
        return self

    def execute(self):
        if self.error is not None:
            raise self.error
        if self.current_range is None:
            return SimpleNamespace(data=self.points)
        start, end = self.current_range
        return SimpleNamespace(data=self.points[start : end + 1])


@pytest.fixture
def verified():
    main.app.dependency_overrides[deps.require_verified_user] = (
        lambda user=Depends(deps.get_current_user): user
    )


def install(client):
    main.app.dependency_overrides[deps.get_user_client] = lambda: client


def test_portfolio_history_requires_authentication(client):
    response = client.get(ENDPOINT)

    assert response.status_code == 401


@pytest.mark.usefixtures("verified")
def test_default_range_formats_values_as_two_decimal_strings(client, make_token):
    fake = FakePortfolioClient(
        [
            {"at": "2026-12-12T10:00:00+00:00", "value": 1234.5},
            {"at": "2026-12-12T10:01:00+00:00", "value": "0"},
        ]
    )
    install(fake)

    response = client.get(ENDPOINT, headers={"Authorization": f"Bearer {make_token()}"})

    assert response.status_code == 200
    assert response.json() == {
        "points": [
            {"at": "2026-12-12T10:00:00+00:00", "value": "1234.50"},
            {"at": "2026-12-12T10:01:00+00:00", "value": "0.00"},
        ]
    }
    assert fake.rpc_call == ("portfolio_history", {"p_range": "1D"})
    assert fake.order_calls == [("at", False)]
    assert fake.range_calls == [(0, 999)]
    assert response.headers["cache-control"] == "no-store"


@pytest.mark.usefixtures("verified")
def test_day_range_fetches_all_points_across_postgrest_page_limit(client, make_token):
    start = datetime(2026, 12, 12, 10, tzinfo=UTC)
    points = [
        {"at": (start + timedelta(minutes=index)).isoformat(), "value": index}
        for index in range(1441)
    ]
    fake = FakePortfolioClient(points)
    install(fake)

    response = client.get(ENDPOINT, headers={"Authorization": f"Bearer {make_token()}"})

    assert response.status_code == 200
    body = response.json()["points"]
    assert len(body) == 1441
    assert body[-1]["value"] == "1440.00"
    assert fake.order_calls == [("at", False), ("at", False)]
    assert fake.range_calls == [(0, 999), (1000, 1999)]


@pytest.mark.usefixtures("verified")
@pytest.mark.parametrize("range_value", ["1S", "1M", "1A"])
def test_requested_range_is_forwarded_to_sql(client, make_token, range_value):
    fake = FakePortfolioClient()
    install(fake)

    response = client.get(
        f"{ENDPOINT}?range={range_value}",
        headers={"Authorization": f"Bearer {make_token()}"},
    )

    assert response.status_code == 200
    assert response.json() == {"points": []}
    assert fake.rpc_call == ("portfolio_history", {"p_range": range_value})


@pytest.mark.usefixtures("verified")
def test_invalid_range_is_rejected_without_database_call(client, make_token):
    fake = FakePortfolioClient()
    install(fake)

    response = client.get(
        f"{ENDPOINT}?range=5A",
        headers={"Authorization": f"Bearer {make_token()}"},
    )

    assert response.status_code == 422
    assert fake.rpc_call is None


@pytest.mark.usefixtures("verified")
def test_sql_error_returns_explicit_server_error(client, make_token):
    install(FakePortfolioClient(error=POSTGREST_ERROR))

    response = client.get(ENDPOINT, headers={"Authorization": f"Bearer {make_token()}"})

    assert response.status_code == 500
    assert response.json()["detail"] == (
        "No s'ha pogut recuperar l'historial de la cartera"
    )
