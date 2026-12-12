"""Tests HTTP de GET /api/v1/account/positions (US6.2, US8.2).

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


class FakeQuotes:
    """Doble de ``asset_quotes`` amb el client d'administració."""

    def __init__(self, rows=None, error=None):
        self.rows = rows or []
        self.error = error
        self.table_name = None
        self.in_args = None

    def table(self, name):
        self.table_name = name
        return self

    def select(self, columns):
        return self

    def in_(self, column, values):
        self.in_args = (column, values)
        return self

    def execute(self):
        if self.error is not None:
            raise self.error
        return SimpleNamespace(data=self.rows)


@pytest.fixture
def quotes():
    """Instal·la el doble de la cotització i el retorna."""

    def install(rows=None, error=None):
        fake = FakeQuotes(rows, error)
        main.app.dependency_overrides[deps.get_admin_client] = lambda: fake
        return fake

    return install


QUOTES = [
    {"id": 7, "name": "Apple Inc.", "ticker": "AAPL", "type": "accio", "price": 182.4},
    {
        "id": 12,
        "name": "iShares Core MSCI World",
        "ticker": "IWDA",
        "type": "etf",
        "price": "95.10",
    },
]

POSTGREST_ERROR = PostgrestAPIError(
    {"message": "permission denied", "code": "42501", "hint": None, "details": None}
)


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
def test_returns_positions_with_asset_data_and_price(
    client, make_token, fake_tables, quotes
):
    """Cada posició porta l'actiu, el preu mitjà, el preu de asset_quotes i les
    unitats lliures, i les unitats com a text (US14.1). Sense vendes pendents,
    totes les unitats són lliures."""
    fake_db = fake_tables(
        {
            "positions": [
                {"asset_id": 7, "units": 3, "avg_price": 150.5},
                # PostgREST pot retornar el numeric com a text
                {"asset_id": 12, "units": "10.00000000", "avg_price": "90.123456"},
            ]
        }
    )
    fake_quotes = quotes(rows=QUOTES)

    token = make_token(sub=SUBJECT)
    response = client.get(ENDPOINT, headers={"Authorization": f"Bearer {token}"})

    assert response.status_code == 200
    assert response.json() == [
        {
            "asset_id": 7,
            "units": "3",
            "available_units": "3",
            "avg_price": "150.5",
            "name": "Apple Inc.",
            "ticker": "AAPL",
            "type": "accio",
            "price": "182.4",
        },
        {
            "asset_id": 12,
            "units": "10",
            "available_units": "10",
            "avg_price": "90.123456",
            "name": "iShares Core MSCI World",
            "ticker": "IWDA",
            "type": "etf",
            "price": "95.10",
        },
    ]
    assert fake_db.eq_args["positions"] == [("user_id", SUBJECT)]
    # El preu és el de la cerca, no close_price_eur de assets
    assert fake_quotes.table_name == "asset_quotes"
    assert fake_quotes.in_args == ("id", [7, 12])


@pytest.mark.usefixtures("verified")
def test_pending_sells_take_units_out_of_the_available_ones(
    client, make_token, fake_tables, quotes
):
    """Les vendes pendents (US6.6) comprometen unitats; les compres pendents no
    en sumen fins que s'executen."""
    fake_tables(
        {
            "positions": [
                {"asset_id": 7, "units": 5, "avg_price": 150.5},
                {"asset_id": 12, "units": 2, "avg_price": 90},
            ],
            "orders": [
                {
                    "side": "venda",
                    "asset_id": 7,
                    "units": "2.00000000",
                    "reserved_amount": None,
                },
                {"side": "venda", "asset_id": 7, "units": 1, "reserved_amount": None},
                {
                    "side": "compra",
                    "asset_id": 12,
                    "units": 4,
                    "reserved_amount": "50.00",
                },
            ],
        }
    )
    quotes(rows=QUOTES)

    token = make_token(sub=SUBJECT)
    body = client.get(ENDPOINT, headers={"Authorization": f"Bearer {token}"}).json()

    assert [(p["asset_id"], p["units"], p["available_units"]) for p in body] == [
        (7, "5", "2"),
        (12, "2", "2"),
    ]


@pytest.mark.usefixtures("verified")
def test_fractional_units_are_exact_text(client, make_token, fake_tables, quotes):
    """Fraccions (US14.1): text exacte i sense zeros sobrants. PostgREST pot
    retornar 0.00000001 com un número, que Python llegeix com el float 1e-08."""
    fake_tables(
        {
            "positions": [
                {"asset_id": 7, "units": "0.00055555", "avg_price": "90000"},
                {"asset_id": 12, "units": 0.00000001, "avg_price": "95"},
            ],
            "orders": [
                {
                    "side": "venda",
                    "asset_id": 7,
                    "units": "0.00010000",
                    "reserved_amount": None,
                },
            ],
        }
    )
    quotes(rows=QUOTES)

    token = make_token(sub=SUBJECT)
    body = client.get(ENDPOINT, headers={"Authorization": f"Bearer {token}"}).json()

    assert [(p["asset_id"], p["units"], p["available_units"]) for p in body] == [
        (7, "0.00055555", "0.00045555"),
        (12, "0.00000001", "0.00000001"),
    ]


@pytest.mark.usefixtures("verified")
def test_without_positions_returns_empty_list(client, make_token, fake_profile, quotes):
    """Sense posicions no és un error ni es consulta la cotització."""
    fake_profile(rows=[])
    fake_quotes = quotes()

    response = client.get(ENDPOINT, headers={"Authorization": f"Bearer {make_token()}"})

    assert response.status_code == 200
    assert response.json() == []
    assert fake_quotes.table_name is None


@pytest.mark.usefixtures("verified")
def test_postgrest_error_returns_500(client, make_token, fake_profile, quotes):
    """Si PostgREST rebutja la consulta, és un 500 amb un missatge propi."""
    fake_profile(error=POSTGREST_ERROR)
    quotes()

    response = client.get(ENDPOINT, headers={"Authorization": f"Bearer {make_token()}"})

    assert response.status_code == 500
    assert response.json()["detail"] == "No s'han pogut recuperar les posicions"


@pytest.mark.usefixtures("verified")
def test_quotes_error_returns_500(client, make_token, fake_profile, quotes):
    """Si no es pot llegir la cotització, tampoc es retornen les posicions."""
    fake_profile(rows=[{"asset_id": 7, "units": 3, "avg_price": 150.5}])
    quotes(error=POSTGREST_ERROR)

    response = client.get(ENDPOINT, headers={"Authorization": f"Bearer {make_token()}"})

    assert response.status_code == 500
    assert response.json()["detail"] == "No s'han pogut recuperar les posicions"


@pytest.mark.usefixtures("verified")
def test_missing_quote_returns_500(client, make_token, fake_tables, quotes):
    """Una posició sense cotització és un error, no una fila sense preu."""
    fake_tables({"positions": [{"asset_id": 99, "units": 1, "avg_price": 10}]})
    quotes(rows=QUOTES)

    response = client.get(ENDPOINT, headers={"Authorization": f"Bearer {make_token()}"})

    assert response.status_code == 500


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
