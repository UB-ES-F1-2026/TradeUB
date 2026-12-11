"""Tests de l'endpoint de l'històric de preus de US10.2."""

from types import SimpleNamespace

import main
from api import deps


class FakePriceClient:
    def __init__(self, asset, points, reference=100.0):
        self.asset = asset
        self.points = points
        self.reference = reference
        self.rpc_calls = []

    def table(self, name):
        assert name == "asset_quotes"
        return self

    def select(self, columns):
        return self

    def eq(self, column, value):
        if self.asset:
            assert (column, value) == ("ticker", self.asset.get("ticker", "AAPL"))
        return self

    def rpc(self, name, params):
        self.rpc_calls.append((name, params))
        return self

    def execute(self):
        if self.rpc_calls and self.rpc_calls[-1][0] == "asset_price_series":
            return SimpleNamespace(data=self.points)
        if self.rpc_calls and self.rpc_calls[-1][0] == "asset_price":
            return SimpleNamespace(data=self.reference)
        return SimpleNamespace(data=[self.asset] if self.asset else [])


def install(client):
    main.app.dependency_overrides[deps.get_admin_client] = lambda: client


def quote(**overrides):
    value = {
        "id": 7,
        "ticker": "AAPL",
        "type": "accio",
        "market_open": True,
    }
    value.update(overrides)
    return value


def test_prices_requires_authentication(client):
    response = client.get("/api/v1/assets/AAPL/prices")

    assert response.status_code == 401


def test_invalid_range_returns_422_without_database_call(client, make_token):
    fake = FakePriceClient(quote(), [])
    install(fake)

    response = client.get(
        "/api/v1/assets/AAPL/prices?range=5A",
        headers={"Authorization": f"Bearer {make_token()}"},
    )

    assert response.status_code == 422
    assert fake.rpc_calls == []


def test_unknown_ticker_returns_issue_message(client, make_token):
    fake = FakePriceClient({}, [])
    install(fake)

    response = client.get(
        "/api/v1/assets/MISSING/prices",
        headers={"Authorization": f"Bearer {make_token()}"},
    )

    assert response.status_code == 404
    assert response.json()["detail"] == "No s'ha trobat l'actiu."


def test_week_range_returns_oldest_first_and_first_point_as_reference(
    client, make_token
):
    rows = [
        {"at": "2026-11-30T10:00:00+00:00", "price": 101.0},
        {"at": "2026-12-01T10:00:00+00:00", "price": 102.0},
    ]
    fake = FakePriceClient(quote(), rows)
    install(fake)

    response = client.get(
        "/api/v1/assets/AAPL/prices?range=1S",
        headers={"Authorization": f"Bearer {make_token()}"},
    )

    assert response.status_code == 200
    assert response.json() == {
        "range": "1S",
        "market_open": True,
        "reference_price": 101.0,
        "points": rows,
    }
    assert fake.rpc_calls[0][0] == "asset_price_series"
    assert fake.rpc_calls[0][1]["p_step"] == "15 minutes"


def test_day_range_uses_previous_close_reference(client, make_token):
    fake = FakePriceClient(
        quote(), [{"at": "2026-12-01T10:00:00+00:00", "price": 102.0}], 99.0
    )
    install(fake)

    response = client.get(
        "/api/v1/assets/AAPL/prices",
        headers={"Authorization": f"Bearer {make_token()}"},
    )

    assert response.status_code == 200
    assert response.json()["reference_price"] == 99.0
    assert [call[0] for call in fake.rpc_calls] == ["asset_price_series", "asset_price"]


def test_crypto_day_is_24_7(client, make_token):
    fake = FakePriceClient(
        quote(id=21, ticker="BTC", type="cripto", market_open=True), []
    )
    install(fake)

    response = client.get(
        "/api/v1/assets/BTC/prices?range=1D",
        headers={"Authorization": f"Bearer {make_token()}"},
    )

    assert response.status_code == 200
    series_params = fake.rpc_calls[0][1]
    assert series_params["p_step"] == "1 minute"


def test_year_range_uses_daily_market_close_series(client, make_token):
    fake = FakePriceClient(quote(), [])
    install(fake)

    response = client.get(
        "/api/v1/assets/AAPL/prices?range=1A",
        headers={"Authorization": f"Bearer {make_token()}"},
    )

    assert response.status_code == 200
    assert fake.rpc_calls[0][0] == "asset_price_series"
    assert fake.rpc_calls[0][1]["p_step"] == "1 day"
    assert fake.rpc_calls[0][1]["p_from"].endswith("T00:00:00+00:00")


def test_closed_market_day_uses_last_session(client, make_token, monkeypatch):
    from api import assets

    real_datetime = assets.datetime

    class FrozenDateTime(real_datetime):
        @classmethod
        def now(cls, tz=None):
            return assets.datetime(2026, 12, 6, 12, 0, tzinfo=assets.UTC)

    fake = FakePriceClient(quote(market_open=False), [])
    install(fake)
    monkeypatch.setattr(assets, "datetime", FrozenDateTime)

    response = client.get(
        "/api/v1/assets/AAPL/prices",
        headers={"Authorization": f"Bearer {make_token()}"},
    )

    assert response.status_code == 200
    params = fake.rpc_calls[0][1]
    assert params["p_from"].startswith("2026-12-04T06:30:00")
    assert params["p_to"].startswith("2026-12-04T21:59:59")
