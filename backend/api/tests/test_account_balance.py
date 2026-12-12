"""Tests HTTP de GET /api/v1/account/balance.

La validacio del token ja es prova a test_users_me.py i la de
require_verified_user a test_identity_verification.py; aqui nomes es
comprova que l'endpoint esta protegit i el seu cos.
"""

from types import SimpleNamespace

import pytest
from fastapi import Depends
from supabase import PostgrestAPIError

import main
from api import deps

ENDPOINT = "/api/v1/account/balance"

SUBJECT = "11111111-2222-3333-4444-555555555555"


@pytest.fixture
def verified():
    """Dona l'usuari per verificat sense saltar-se la validacio del token."""
    main.app.dependency_overrides[deps.require_verified_user] = (
        lambda user=Depends(deps.get_current_user): user
    )


def test_missing_header_returns_401(client):
    """Sense sessio no es pot consultar el saldo."""
    response = client.get(ENDPOINT)

    assert response.status_code == 401


def test_unverified_user_returns_403(client, make_token, fake_profile):
    """Sense DNI verificat ni termes acceptats no es consulta el saldo."""
    fake_db = fake_profile(rows=[])

    response = client.get(ENDPOINT, headers={"Authorization": f"Bearer {make_token()}"})

    assert response.status_code == 403
    assert response.json()["detail"] == (
        "Cal verificar la identitat i acceptar els termes per operar"
    )
    assert fake_db.table_name == "profiles"


ACCOUNT = {
    "balance": 10000.0,
    "currency": "EUR",
    "updated_at": "2026-11-01T10:00:00+00:00",
}


@pytest.mark.usefixtures("verified")
def test_returns_balance_of_token_subject(client, make_token, fake_tables):
    """Retorna el saldo i el filtra pel sub del token. Sense ordres pendents,
    no hi ha res reservat i tot el saldo és disponible."""
    fake_db = fake_tables({"accounts": [ACCOUNT]})

    token = make_token(sub=SUBJECT)
    response = client.get(ENDPOINT, headers={"Authorization": f"Bearer {token}"})

    assert response.status_code == 200
    assert response.json() == {**ACCOUNT, "reserved": 0.0, "available": 10000.0}
    assert fake_db.eq_args["accounts"] == [("user_id", SUBJECT)]


@pytest.mark.usefixtures("verified")
def test_pending_buys_reserve_part_of_the_balance(client, make_token, fake_tables):
    """Les compres pendents (US6.6) reserven el total estimat; les vendes
    pendents no reserven diners."""
    fake_db = fake_tables(
        {
            "accounts": [ACCOUNT],
            "orders": [
                {
                    "side": "compra",
                    "asset_id": 7,
                    "units": 2,
                    "reserved_amount": "425.80",
                },
                {"side": "compra", "asset_id": 9, "units": 1, "reserved_amount": 100},
                {
                    "side": "venda",
                    "asset_id": 7,
                    "units": "1.00000000",
                    "reserved_amount": None,
                },
            ],
        }
    )

    token = make_token(sub=SUBJECT)
    body = client.get(ENDPOINT, headers={"Authorization": f"Bearer {token}"}).json()

    assert body["reserved"] == 525.8
    assert body["available"] == 9474.2
    assert fake_db.eq_args["orders"] == [("user_id", SUBJECT), ("status", "pendent")]


@pytest.mark.usefixtures("verified")
def test_no_account_returns_404(client, make_token, fake_profile):
    """Sense fila a accounts es retorna 404."""
    fake_profile(rows=[])

    response = client.get(ENDPOINT, headers={"Authorization": f"Bearer {make_token()}"})

    assert response.status_code == 404
    assert response.json()["detail"] == "Compte no trobat"


@pytest.mark.usefixtures("verified")
def test_postgrest_error_returns_500(client, make_token, fake_profile):
    """Si PostgREST rebutja la consulta, es un 500 amb un missatge propi."""
    fake_profile(
        error=PostgrestAPIError(
            {
                "message": "permission denied",
                "code": "42501",
                "hint": None,
                "details": None,
            }
        )
    )

    response = client.get(ENDPOINT, headers={"Authorization": f"Bearer {make_token()}"})

    assert response.status_code == 500
    assert response.json()["detail"] == "No s'ha pogut recuperar el saldo"


class FakeTablesClient:
    """Client de l'usuari amb una llista de files per taula (US6.6: el saldo i
    les posicions també llegeixen les ordres pendents). Guarda els filtres
    eq() de cada taula."""

    def __init__(self, tables, error=None):
        self.tables = tables
        self.error = error
        self.eq_args = {}
        self._table = None

    def table(self, name):
        self._table = name
        self.eq_args.setdefault(name, [])
        return self

    def select(self, *columns):
        return self

    def eq(self, column, value):
        self.eq_args[self._table].append((column, value))
        return self

    def execute(self):
        if self.error is not None:
            raise self.error
        return SimpleNamespace(data=self.tables.get(self._table, []))


@pytest.fixture
def fake_tables():
    def install(tables, error=None):
        fake = FakeTablesClient(tables, error)
        main.app.dependency_overrides[deps.get_user_client] = lambda: fake
        return fake

    yield install
    main.app.dependency_overrides.clear()
