"""Tests HTTP de GET /api/v1/account/positions (US6.2).

La validació del token ja es prova a test_users_me.py i la de
require_verified_user a test_identity_verification.py; aquí només es
comprova que l'endpoint està protegit i el seu cos.
"""

from types import SimpleNamespace

import pytest
from fastapi import Depends
from supabase import PostgrestAPIError

import main
from api import deps

ENDPOINT = "/api/v1/account/positions"

SUBJECT = "11111111-2222-3333-4444-555555555555"


@pytest.fixture
def verified():
    """Dona l'usuari per verificat sense saltar-se la validació del token."""
    main.app.dependency_overrides[deps.require_verified_user] = (
        lambda user=Depends(deps.get_current_user): user
    )


def test_missing_header_returns_401(client):
    """Sense sessió no es poden consultar les posicions."""
    response = client.get(ENDPOINT)

    assert response.status_code == 401


def test_unverified_user_returns_403(client, make_token, fake_profile):
    """Sense DNI verificat ni termes acceptats no es consulten les posicions."""
    fake_db = fake_profile(rows=[])

    response = client.get(ENDPOINT, headers={"Authorization": f"Bearer {make_token()}"})

    assert response.status_code == 403
    assert fake_db.table_name == "profiles"


@pytest.mark.usefixtures("verified")
def test_returns_positions_of_token_subject(client, make_token, fake_tables):
    """Retorna l'actiu i les unitats com a text, filtrades pel sub del token.
    Sense vendes pendents, totes les unitats són lliures."""
    fake_db = fake_tables(
        {
            "positions": [
                {"asset_id": 7, "units": 3},
                # PostgREST pot retornar el numeric com a text
                {"asset_id": 12, "units": "10.00000000"},
            ]
        }
    )

    token = make_token(sub=SUBJECT)
    response = client.get(ENDPOINT, headers={"Authorization": f"Bearer {token}"})

    assert response.status_code == 200
    assert response.json() == [
        {"asset_id": 7, "units": "3", "available_units": "3"},
        {"asset_id": 12, "units": "10", "available_units": "10"},
    ]
    assert fake_db.eq_args["positions"] == [("user_id", SUBJECT)]


@pytest.mark.usefixtures("verified")
def test_pending_sells_take_units_out_of_the_available_ones(client, make_token, fake_tables):
    """Les vendes pendents (US6.6) comprometen unitats; les compres pendents no
    en sumen fins que s'executen."""
    fake_tables(
        {
            "positions": [{"asset_id": 7, "units": 5}, {"asset_id": 12, "units": 2}],
            "orders": [
                {"side": "venda", "asset_id": 7, "units": "2.00000000", "reserved_amount": None},
                {"side": "venda", "asset_id": 7, "units": 1, "reserved_amount": None},
                {"side": "compra", "asset_id": 12, "units": 4, "reserved_amount": "50.00"},
            ],
        }
    )

    token = make_token(sub=SUBJECT)
    body = client.get(ENDPOINT, headers={"Authorization": f"Bearer {token}"}).json()

    assert body == [
        {"asset_id": 7, "units": "5", "available_units": "2"},
        {"asset_id": 12, "units": "2", "available_units": "2"},
    ]


@pytest.mark.usefixtures("verified")
def test_fractional_units_are_exact_text(client, make_token, fake_tables):
    """Fraccions (US14.1): text exacte i sense zeros sobrants. PostgREST pot
    retornar 0.00000001 com un número, que Python llegeix com el float 1e-08."""
    fake_tables(
        {
            "positions": [
                {"asset_id": 7, "units": "0.00055555"},
                {"asset_id": 12, "units": 0.00000001},
            ],
            "orders": [
                {"side": "venda", "asset_id": 7, "units": "0.00010000", "reserved_amount": None},
            ],
        }
    )

    token = make_token(sub=SUBJECT)
    body = client.get(ENDPOINT, headers={"Authorization": f"Bearer {token}"}).json()

    assert body == [
        {"asset_id": 7, "units": "0.00055555", "available_units": "0.00045555"},
        {"asset_id": 12, "units": "0.00000001", "available_units": "0.00000001"},
    ]


@pytest.mark.usefixtures("verified")
def test_without_positions_returns_empty_list(client, make_token, fake_profile):
    """Sense posicions no és un error: llista buida."""
    fake_profile(rows=[])

    response = client.get(ENDPOINT, headers={"Authorization": f"Bearer {make_token()}"})

    assert response.status_code == 200
    assert response.json() == []


@pytest.mark.usefixtures("verified")
def test_postgrest_error_returns_500(client, make_token, fake_profile):
    """Si PostgREST rebutja la consulta, és un 500 amb un missatge propi."""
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
    assert response.json()["detail"] == "No s'han pogut recuperar les posicions"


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
