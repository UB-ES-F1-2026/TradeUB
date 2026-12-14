"""Tests HTTP de /api/v1/notifications (US11.1, #225).

La validació del token ja es prova a test_users_me.py. Els triggers que creen
els avisos i el RLS es proven contra Postgres a
supabase/tests/notifications.test.sql: aquí es comprova el contracte dels
endpoints i que tot es filtra pel ``sub`` del token.
"""

from types import SimpleNamespace

import pytest
from supabase import PostgrestAPIError

import main
from api import deps
from api.notifications import MARK_READ_ERROR, NOTIFICATIONS_ERROR, UNREAD_COUNT_ERROR

SUBJECT = "11111111-2222-3333-4444-555555555555"
ENDPOINT = "/api/v1/notifications"
ORDER_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"

EXECUTED = {
    "id": "n2",
    "kind": "ordre_executada",
    "created_at": "2026-12-07T09:00:00+00:00",
    "read_at": None,
    "order_id": ORDER_ID,
    "orders": {
        "side": "compra",
        "units": "3.00000000",
        "rejection_reason": None,
        "assets": {"ticker": "AAPL"},
    },
    "price_alerts": None,
}
PRICE_ALERT = {
    "id": "n3",
    "kind": "alerta_preu",
    "created_at": "2026-12-13T10:00:00+00:00",
    "read_at": None,
    "order_id": None,
    "orders": None,
    "price_alerts": {
        "target_price": "250.00",
        "direction": "puja",
        "assets": {"ticker": "AAPL"},
    },
}
PASSWORD = {
    "id": "n1",
    "kind": "contrasenya_canviada",
    "created_at": "2026-12-06T18:00:00+00:00",
    "read_at": "2026-12-06T19:00:00+00:00",
    "order_id": None,
    "orders": None,
    "price_alerts": None,
}


class FakeNotificationsClient:
    """Doble encadenable de Supabase que guarda cada crida, en ordre.

    No filtra les files: retorna ``rows`` com a ``data`` i ``count``.
    """

    def __init__(self, rows=None, count=None, error=None):
        self.rows = rows or []
        self.count = count
        self.error = error
        self.calls = []

    def __getattr__(self, method):
        def record(*args, **kwargs):
            self.calls.append((method, args, kwargs))
            return self

        return record

    def execute(self):
        if self.error is not None:
            raise self.error
        return SimpleNamespace(data=self.rows, count=self.count)


@pytest.fixture
def fake_db():
    """Substitueix el client de l'usuari i el d'administració pel mateix doble."""

    def install(**kwargs):
        fake = FakeNotificationsClient(**kwargs)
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
    [("get", ""), ("get", "/unread-count"), ("post", "/read")],
)
def test_missing_header_returns_401(client, method, path):
    response = getattr(client, method)(ENDPOINT + path)

    assert response.status_code == 401


# --- GET /notifications ---


def test_list_returns_text_and_read_flag_newest_first(client, make_token, fake_db):
    fake = fake_db(rows=[EXECUTED, PASSWORD])

    response = client.get(ENDPOINT, headers=auth(make_token))

    assert response.status_code == 200
    assert response.json() == {
        "notifications": [
            {
                "id": "n2",
                "created_at": "2026-12-07T09:00:00+00:00",
                "text": "S'ha executat la teva ordre de compra de 3 AAPL.",
                "order_id": ORDER_ID,
                "ticker": None,
                "read": False,
            },
            {
                "id": "n1",
                "created_at": "2026-12-06T18:00:00+00:00",
                "text": "S'ha canviat la contrasenya.",
                "order_id": None,
                "ticker": None,
                "read": True,
            },
        ]
    }
    assert ("table", ("notifications",), {}) in fake.calls
    assert ("eq", ("user_id", SUBJECT), {}) in fake.calls
    orders = [call for call in fake.calls if call[0] == "order"]
    assert orders == [
        ("order", ("created_at",), {"desc": True}),
        ("order", ("id",), {"desc": True}),
    ]


def test_list_reads_the_order_with_the_user_client(client, make_token, fake_db):
    fake = fake_db()

    client.get(ENDPOINT, headers=auth(make_token))

    select = next(call for call in fake.calls if call[0] == "select")
    assert "orders(side, units, rejection_reason, assets(ticker))" in select[1][0]


def test_list_price_alert_notice_has_the_text_and_the_ticker(
    client, make_token, fake_db
):
    fake_db(rows=[PRICE_ALERT])

    response = client.get(ENDPOINT, headers=auth(make_token))

    assert response.json()["notifications"] == [
        {
            "id": "n3",
            "created_at": "2026-12-13T10:00:00+00:00",
            "text": "AAPL ha pujat fins a 250,00 €, el preu de la teva alerta.",
            "order_id": None,
            "ticker": "AAPL",
            "read": False,
        }
    ]


def test_list_reads_the_price_alert_with_the_user_client(client, make_token, fake_db):
    fake = fake_db()

    client.get(ENDPOINT, headers=auth(make_token))

    select = next(call for call in fake.calls if call[0] == "select")
    assert "price_alerts(target_price, direction, assets(ticker))" in select[1][0]


def test_list_without_notifications_is_empty(client, make_token, fake_db):
    fake_db()

    response = client.get(ENDPOINT, headers=auth(make_token))

    assert response.status_code == 200
    assert response.json() == {"notifications": []}


def test_list_database_error_returns_500(client, make_token, fake_db):
    fake_db(error=database_error())

    response = client.get(ENDPOINT, headers=auth(make_token))

    assert response.status_code == 500
    assert response.json()["detail"] == NOTIFICATIONS_ERROR


# --- GET /notifications/unread-count ---


def test_unread_count_counts_the_users_unread(client, make_token, fake_db):
    fake = fake_db(count=4)

    response = client.get(f"{ENDPOINT}/unread-count", headers=auth(make_token))

    assert response.status_code == 200
    assert response.json() == {"unread_count": 4}
    assert ("select", ("id",), {"count": "exact", "head": True}) in fake.calls
    assert ("eq", ("user_id", SUBJECT), {}) in fake.calls
    assert ("is_", ("read_at", "null"), {}) in fake.calls


def test_unread_count_without_count_is_zero(client, make_token, fake_db):
    fake_db(count=None)

    response = client.get(f"{ENDPOINT}/unread-count", headers=auth(make_token))

    assert response.json() == {"unread_count": 0}


def test_unread_count_database_error_returns_500(client, make_token, fake_db):
    fake_db(error=database_error())

    response = client.get(f"{ENDPOINT}/unread-count", headers=auth(make_token))

    assert response.status_code == 500
    assert response.json()["detail"] == UNREAD_COUNT_ERROR


# --- POST /notifications/read ---


def test_mark_read_updates_only_the_users_unread(client, make_token, fake_db):
    fake = fake_db(rows=[{"id": "n1"}, {"id": "n2"}])

    response = client.post(f"{ENDPOINT}/read", headers=auth(make_token))

    assert response.status_code == 200
    assert response.json() == {"marked_read": 2}
    update = next(call for call in fake.calls if call[0] == "update")
    assert set(update[1][0]) == {"read_at"}
    assert ("eq", ("user_id", SUBJECT), {}) in fake.calls
    assert ("is_", ("read_at", "null"), {}) in fake.calls


def test_mark_read_ignores_ids_in_the_request(client, make_token, fake_db):
    """L'usuari surt del token: un user_id a la petició no canvia res."""
    fake = fake_db()

    client.post(
        f"{ENDPOINT}/read",
        params={"user_id": "99999999-9999-4999-8999-999999999999"},
        json={"user_id": "99999999-9999-4999-8999-999999999999"},
        headers=auth(make_token),
    )

    eqs = [call for call in fake.calls if call[0] == "eq"]
    assert eqs == [("eq", ("user_id", SUBJECT), {})]


def test_mark_read_database_error_returns_500(client, make_token, fake_db):
    fake_db(error=database_error())

    response = client.post(f"{ENDPOINT}/read", headers=auth(make_token))

    assert response.status_code == 500
    assert response.json()["detail"] == MARK_READ_ERROR
