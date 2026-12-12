"""Tests HTTP de POST /api/v1/orders/{order_id}/cancel (US6.7, #210).

La validació del token ja es prova a test_users_me.py i la de
require_verified_user a test_identity_verification.py. La cancel·lació de
veritat (reserves, estats, bloquejos) es prova contra Postgres a
supabase/tests/cancel_order.test.sql: aquí es comprova el contracte de
l'endpoint.
"""

from types import SimpleNamespace

import pytest
from fastapi import Depends
from supabase import PostgrestAPIError

import main
from api import deps
from api.orders import CANCEL_ERROR, ORDER_NOT_CANCELLABLE_ERROR, ORDER_NOT_FOUND_ERROR

SUBJECT = "11111111-2222-3333-4444-555555555555"
ORDER_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"
ENDPOINT = f"/api/v1/orders/{ORDER_ID}/cancel"


class FakeCancelAdmin:
    """Client d'administració que guarda cada crida rpc, en ordre.

    ``errors`` diu quina funció falla i amb quin error.
    """

    def __init__(self, errors=None):
        self.errors = errors or {}
        self.calls = []

    def rpc(self, name, params):
        self.calls.append((name, params))
        self._pending = name
        return self

    def execute(self):
        if self._pending in self.errors:
            raise self.errors[self._pending]
        if self._pending == "execute_due_orders":
            return SimpleNamespace(data=0)
        return SimpleNamespace(data={"order_id": ORDER_ID, "status": "cancellada"})


@pytest.fixture
def cancel_admin():
    """Usuari verificat (amb el token real) i el client d'administració substituït."""

    def install(errors=None):
        admin = FakeCancelAdmin(errors)
        main.app.dependency_overrides[deps.require_verified_user] = (
            lambda user=Depends(deps.get_current_user): user
        )
        main.app.dependency_overrides[deps.get_admin_client] = lambda: admin
        return admin

    yield install
    main.app.dependency_overrides.clear()


def post(client, make_token, endpoint=ENDPOINT):
    return client.post(
        endpoint, headers={"Authorization": f"Bearer {make_token(sub=SUBJECT)}"}
    )


def database_error(code):
    return PostgrestAPIError({"code": code, "message": "boom"})


def test_missing_header_returns_401(client):
    response = client.post(ENDPOINT)

    assert response.status_code == 401


def test_unverified_user_returns_403(client, make_token, fake_profile):
    """Sense DNI verificat ni termes acceptats no es cancel·la res."""
    fake_profile(rows=[])

    response = post(client, make_token)

    assert response.status_code == 403


def test_cancels_the_order(client, make_token, cancel_admin):
    cancel_admin()

    response = post(client, make_token)

    assert response.status_code == 200
    assert response.json() == {"order_id": ORDER_ID, "status": "cancellada"}


def test_executes_due_orders_first_with_the_token_subject(
    client, make_token, cancel_admin
):
    """Primer les ordres que ja han tingut l'obertura, després la cancel·lació,
    sempre amb l'usuari del token. No demana el PIN."""
    admin = cancel_admin()

    post(client, make_token)

    assert admin.calls == [
        ("execute_due_orders", {"p_user_id": SUBJECT}),
        ("cancel_order", {"p_user_id": SUBJECT, "p_order_id": ORDER_ID}),
    ]


@pytest.mark.parametrize(
    ("code", "status", "detail"),
    [
        ("P0007", 404, ORDER_NOT_FOUND_ERROR),
        ("P0008", 409, ORDER_NOT_CANCELLABLE_ERROR),
        ("42501", 500, CANCEL_ERROR),
        (None, 500, CANCEL_ERROR),
    ],
)
def test_maps_database_errors(client, make_token, cancel_admin, code, status, detail):
    cancel_admin(errors={"cancel_order": database_error(code)})

    response = post(client, make_token)

    assert response.status_code == status
    assert response.json()["detail"] == detail


def test_failing_execution_does_not_cancel(client, make_token, cancel_admin):
    """Si no es poden executar les ordres que ja toquen, no es cancel·la res."""
    admin = cancel_admin(errors={"execute_due_orders": database_error(None)})

    response = post(client, make_token)

    assert response.status_code == 500
    assert response.json()["detail"] == CANCEL_ERROR
    assert [name for name, _ in admin.calls] == ["execute_due_orders"]


def test_invalid_order_id_returns_422(client, make_token, cancel_admin):
    admin = cancel_admin()

    response = post(client, make_token, "/api/v1/orders/no-es-un-uuid/cancel")

    assert response.status_code == 422
    assert admin.calls == []
