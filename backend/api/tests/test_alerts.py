"""Tests HTTP de /api/v1/alerts (US15.1, #298).

La validació del token ja es prova a test_users_me.py. La comprovació de les
alertes, l'avís i el RLS es proven contra Postgres a
supabase/tests/price_alerts.test.sql: aquí es comprova el contracte dels
endpoints, la direcció i que tot es filtra pel ``sub`` del token.
"""

from types import SimpleNamespace

import pytest
from supabase import PostgrestAPIError

import main
from api import deps
from api.alerts import (
    ALERT_NOT_FOUND_ERROR,
    ALERTS_ERROR,
    ASSET_NOT_FOUND_ERROR,
    CREATE_ERROR,
    DELETE_ERROR,
    INVALID_TARGET_ERROR,
    QUOTE_ERROR,
    TARGET_DECIMALS_ERROR,
    TARGET_EQUALS_PRICE_ERROR,
    TARGET_TOO_HIGH_ERROR,
)

SUBJECT = "11111111-2222-3333-4444-555555555555"
ENDPOINT = "/api/v1/alerts"
ALERT_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"

QUOTE = {"id": 1, "ticker": "AAPL", "price": 200.5}
CREATED = {
    "id": ALERT_ID,
    "user_id": SUBJECT,
    "asset_id": 1,
    "target_price": 250,
    "direction": "puja",
    "created_at": "2026-12-13T10:00:00+00:00",
    "triggered_at": None,
}
ACTIVE = {
    "id": ALERT_ID,
    "target_price": "180.00",
    "direction": "baixa",
    "created_at": "2026-12-13T10:00:00+00:00",
    "assets": {"ticker": "AAPL"},
}


class FakeAlertsClient:
    """Doble encadenable de Supabase que guarda cada crida, en ordre.

    Cada ``table(...)`` tria el resultat de la taula: ``tables`` diu les files
    de cadascuna, i ``errors``, l'error que ha de llançar. No filtra res.
    """

    def __init__(self, tables=None, errors=None):
        self.tables = tables or {}
        self.errors = errors or {}
        self.calls = []
        self.current = None

    def table(self, name):
        self.calls.append(("table", (name,), {}))
        self.current = name
        return self

    def __getattr__(self, method):
        def record(*args, **kwargs):
            self.calls.append((method, args, kwargs))
            return self

        return record

    def execute(self):
        if self.current in self.errors:
            raise self.errors[self.current]
        return SimpleNamespace(data=self.tables.get(self.current, []))

    def calls_on(self, table):
        """Crides fetes després de ``table(table)``, fins a la taula següent."""
        result, inside = [], False
        for call in self.calls:
            if call[0] == "table":
                inside = call[1] == (table,)
            elif inside:
                result.append(call)
        return result


@pytest.fixture
def fake_db():
    """Substitueix el client de l'usuari i el d'administració pel mateix doble."""

    def install(**kwargs):
        fake = FakeAlertsClient(**kwargs)
        main.app.dependency_overrides[deps.get_user_client] = lambda: fake
        main.app.dependency_overrides[deps.get_admin_client] = lambda: fake
        return fake

    yield install
    main.app.dependency_overrides.clear()


def auth(make_token):
    return {"Authorization": f"Bearer {make_token(sub=SUBJECT)}"}


def database_error():
    return PostgrestAPIError({"code": "XX000", "message": "boom"})


@pytest.mark.parametrize(
    ("method", "path"),
    [("post", ""), ("get", ""), ("delete", f"/{ALERT_ID}")],
)
def test_missing_header_returns_401(client, method, path):
    response = getattr(client, method)(ENDPOINT + path)

    assert response.status_code == 401


# --- POST /alerts (C1) ---


@pytest.mark.parametrize(
    ("target_price", "direction"),
    [("250", "puja"), ("200.51", "puja"), ("200.49", "baixa"), ("0.01", "baixa")],
)
def test_create_sets_the_direction_from_the_current_price(
    client, make_token, fake_db, target_price, direction
):
    fake = fake_db(tables={"asset_quotes": [QUOTE], "price_alerts": [CREATED]})

    response = client.post(
        ENDPOINT,
        json={"ticker": "aapl", "target_price": target_price},
        headers=auth(make_token),
    )

    assert response.status_code == 201
    inserts = [call for call in fake.calls_on("price_alerts") if call[0] == "insert"]
    assert inserts == [
        (
            "insert",
            (
                {
                    "user_id": SUBJECT,
                    "asset_id": 1,
                    "target_price": target_price,
                    "direction": direction,
                },
            ),
            {},
        )
    ]


def test_create_reads_the_quote_by_upper_ticker_and_returns_the_alert(
    client, make_token, fake_db
):
    fake = fake_db(tables={"asset_quotes": [QUOTE], "price_alerts": [CREATED]})

    response = client.post(
        ENDPOINT,
        json={"ticker": "aapl", "target_price": "250"},
        headers=auth(make_token),
    )

    assert response.json() == {
        "id": ALERT_ID,
        "ticker": "AAPL",
        "target_price": "250.00",
        "direction": "puja",
        "created_at": "2026-12-13T10:00:00+00:00",
    }
    assert ("eq", ("ticker", "AAPL"), {}) in fake.calls_on("asset_quotes")


@pytest.mark.parametrize(
    ("target_price", "detail"),
    [
        ("0", INVALID_TARGET_ERROR),
        ("-5", INVALID_TARGET_ERROR),
        ("10.005", TARGET_DECIMALS_ERROR),
        ("10000000000", TARGET_TOO_HIGH_ERROR),
    ],
)
def test_create_rejects_an_invalid_target_without_writing(
    client, make_token, fake_db, target_price, detail
):
    fake = fake_db(tables={"asset_quotes": [QUOTE]})

    response = client.post(
        ENDPOINT,
        json={"ticker": "AAPL", "target_price": target_price},
        headers=auth(make_token),
    )

    assert response.status_code == 422
    assert response.json()["detail"] == detail
    assert fake.calls_on("price_alerts") == []


@pytest.mark.parametrize("target_price", ["200.5", "200.50"])
def test_create_rejects_the_current_price(client, make_token, fake_db, target_price):
    fake = fake_db(tables={"asset_quotes": [QUOTE]})

    response = client.post(
        ENDPOINT,
        json={"ticker": "AAPL", "target_price": target_price},
        headers=auth(make_token),
    )

    assert response.status_code == 422
    assert response.json()["detail"] == TARGET_EQUALS_PRICE_ERROR
    assert ("table", ("price_alerts",), {}) not in fake.calls


@pytest.mark.parametrize("ticker", ["NOPE", "AA-PL"])
def test_create_unknown_asset_returns_404(client, make_token, fake_db, ticker):
    fake_db(tables={"asset_quotes": []})

    response = client.post(
        ENDPOINT,
        json={"ticker": ticker, "target_price": "10"},
        headers=auth(make_token),
    )

    assert response.status_code == 404
    assert response.json()["detail"] == ASSET_NOT_FOUND_ERROR


def test_create_quote_error_returns_500(client, make_token, fake_db):
    fake_db(errors={"asset_quotes": database_error()})

    response = client.post(
        ENDPOINT,
        json={"ticker": "AAPL", "target_price": "250"},
        headers=auth(make_token),
    )

    assert response.status_code == 500
    assert response.json()["detail"] == QUOTE_ERROR


def test_create_insert_error_returns_500(client, make_token, fake_db):
    fake_db(
        tables={"asset_quotes": [QUOTE]},
        errors={"price_alerts": database_error()},
    )

    response = client.post(
        ENDPOINT,
        json={"ticker": "AAPL", "target_price": "250"},
        headers=auth(make_token),
    )

    assert response.status_code == 500
    assert response.json()["detail"] == CREATE_ERROR


# --- GET /alerts (C3) ---


def test_list_returns_the_users_active_alerts_newest_first(client, make_token, fake_db):
    fake = fake_db(tables={"price_alerts": [ACTIVE]})

    response = client.get(ENDPOINT, headers=auth(make_token))

    assert response.status_code == 200
    assert response.json() == {
        "alerts": [
            {
                "id": ALERT_ID,
                "ticker": "AAPL",
                "target_price": "180.00",
                "direction": "baixa",
                "created_at": "2026-12-13T10:00:00+00:00",
            }
        ]
    }
    calls = fake.calls_on("price_alerts")
    assert ("eq", ("user_id", SUBJECT), {}) in calls
    assert ("is_", ("triggered_at", "null"), {}) in calls
    assert not any(call[1][0] == "assets.ticker" for call in calls if call[0] == "eq")
    assert [call for call in calls if call[0] == "order"] == [
        ("order", ("created_at",), {"desc": True}),
        ("order", ("id",), {"desc": True}),
    ]


def test_list_filters_by_upper_ticker(client, make_token, fake_db):
    fake = fake_db(tables={"price_alerts": [ACTIVE]})

    response = client.get(ENDPOINT, params={"ticker": "aapl"}, headers=auth(make_token))

    assert response.status_code == 200
    calls = fake.calls_on("price_alerts")
    assert ("eq", ("assets.ticker", "AAPL"), {}) in calls
    select = next(call for call in calls if call[0] == "select")
    assert "assets!inner(ticker)" in select[1][0]


def test_list_invalid_ticker_is_empty_without_querying(client, make_token, fake_db):
    fake = fake_db(tables={"price_alerts": [ACTIVE]})

    response = client.get(ENDPOINT, params={"ticker": "a.b"}, headers=auth(make_token))

    assert response.json() == {"alerts": []}
    assert fake.calls == []


def test_list_database_error_returns_500(client, make_token, fake_db):
    fake_db(errors={"price_alerts": database_error()})

    response = client.get(ENDPOINT, headers=auth(make_token))

    assert response.status_code == 500
    assert response.json()["detail"] == ALERTS_ERROR


# --- DELETE /alerts/{id} (C3) ---


def test_delete_removes_only_the_users_active_alert(client, make_token, fake_db):
    fake = fake_db(tables={"price_alerts": [CREATED]})

    response = client.delete(f"{ENDPOINT}/{ALERT_ID}", headers=auth(make_token))

    assert response.status_code == 204
    assert response.content == b""
    assert fake.calls_on("price_alerts") == [
        ("delete", (), {}),
        ("eq", ("id", ALERT_ID), {}),
        ("eq", ("user_id", SUBJECT), {}),
        ("is_", ("triggered_at", "null"), {}),
    ]


def test_delete_missing_other_users_or_triggered_alert_returns_404(
    client, make_token, fake_db
):
    # Els filtres de user_id i triggered_at no esborren cap fila
    fake_db(tables={"price_alerts": []})

    response = client.delete(f"{ENDPOINT}/{ALERT_ID}", headers=auth(make_token))

    assert response.status_code == 404
    assert response.json()["detail"] == ALERT_NOT_FOUND_ERROR


def test_delete_invalid_id_returns_404_without_querying(client, make_token, fake_db):
    fake = fake_db()

    response = client.delete(f"{ENDPOINT}/no-es-un-uuid", headers=auth(make_token))

    assert response.status_code == 404
    assert response.json()["detail"] == ALERT_NOT_FOUND_ERROR
    assert fake.calls == []


def test_delete_database_error_returns_500(client, make_token, fake_db):
    fake_db(errors={"price_alerts": database_error()})

    response = client.delete(f"{ENDPOINT}/{ALERT_ID}", headers=auth(make_token))

    assert response.status_code == 500
    assert response.json()["detail"] == DELETE_ERROR
