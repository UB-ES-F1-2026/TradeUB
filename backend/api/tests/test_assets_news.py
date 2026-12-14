"""Tests HTTP de GET /api/v1/assets/news (US17.2, #220) i del detall
GET /api/v1/assets/news/{id} (US17.4, #296).

El RLS d'asset_news i el seed es proven contra Postgres a
supabase/tests/asset_news.test.sql: aquí es comprova que l'endpoint està
protegit, la consulta que arriba a PostgREST i el cos.
"""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest
from supabase import PostgrestAPIError

import main
from api import deps
from api.assets import (
    MAX_BIGINT,
    NEWS_COLUMNS,
    NEWS_DETAIL_COLUMNS,
    NEWS_DETAIL_ERROR,
    NEWS_ERROR,
    NEWS_NOT_FOUND,
)

ENDPOINT = "/api/v1/assets/news"

APPLE = {"id": 7, "ticker": "AAPL", "name": "Apple"}
BITCOIN = {"id": 21, "ticker": "BTC", "name": "Bitcoin"}

ROWS = [
    {
        "id": 1,
        "title": "La demanda de dispositius intel·ligents marca el ritme del sector tecnològic",
        "sector": "tecnologia",
        "image_key": "tecnologia",
        "days_ago": 0,
        "assets": APPLE,
    },
    {
        "id": 26,
        "title": "La regulació europea dels criptoactius entra en una nova fase",
        "sector": "cripto",
        "image_key": "cripto",
        "days_ago": 3,
        "assets": BITCOIN,
    },
]


class FakeNewsClient:
    """Doble de table().select().order().order().execute() amb el client de
    l'usuari. Guarda cada crida per comprovar-la; no ordena les files."""

    def __init__(self, rows, error):
        self.rows = rows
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
        if self.error is not None:
            raise self.error
        return SimpleNamespace(data=self.rows)


@pytest.fixture
def fake_news():
    def install(rows=None, error=None):
        fake = FakeNewsClient(rows or [], error)
        main.app.dependency_overrides[deps.get_user_client] = lambda: fake
        return fake

    yield install
    main.app.dependency_overrides.clear()


def get(client, make_token, path=ENDPOINT):
    return client.get(path, headers={"Authorization": f"Bearer {make_token()}"})


def test_missing_header_returns_401(client):
    response = client.get(ENDPOINT)

    assert response.status_code == 401


def test_returns_headlines_with_date_and_asset(client, make_token, fake_news):
    """La data és avui − days_ago i l'actiu arriba amb l'id, el ticker i el nom."""
    fake_news(rows=ROWS)
    today = datetime.now(UTC).date()

    response = get(client, make_token)

    assert response.status_code == 200
    assert response.json() == [
        {
            "id": 1,
            "title": ROWS[0]["title"],
            "sector": "tecnologia",
            "image_key": "tecnologia",
            "date": today.isoformat(),
            "asset": APPLE,
        },
        {
            "id": 26,
            "title": ROWS[1]["title"],
            "sector": "cripto",
            "image_key": "cripto",
            "date": (today - timedelta(days=3)).isoformat(),
            "asset": BITCOIN,
        },
    ]


def test_one_query_newest_first(client, make_token, fake_news):
    """Una sola consulta amb l'embed de l'actiu, del més recent al més antic."""
    fake = fake_news(rows=ROWS)

    get(client, make_token)

    assert fake.calls == [
        ("table", "asset_news"),
        ("select", NEWS_COLUMNS),
        ("order", "days_ago"),
        ("order", "id"),
    ]
    assert "assets(id, ticker, name)" in NEWS_COLUMNS


def test_without_headlines_returns_empty_list(client, make_token, fake_news):
    fake_news(rows=[])

    response = get(client, make_token)

    assert response.status_code == 200
    assert response.json() == []


def test_postgrest_error_returns_500(client, make_token, fake_news):
    fake_news(error=PostgrestAPIError({"message": "boom", "code": "42501"}))

    response = get(client, make_token)

    assert response.status_code == 500
    assert response.json()["detail"] == NEWS_ERROR


def test_news_is_not_read_as_a_ticker(client, make_token, fake_news):
    """/news ha d'anar abans de la fitxa (/{ticker}, US10.1): FastAPI prova les
    rutes en ordre, i "news" es llegiria com un ticker i donaria 404."""
    fake = fake_news(rows=ROWS)

    response = get(client, make_token)

    assert response.status_code == 200
    assert ("table", "asset_news") in fake.calls


# --- Detall d'una notícia (US17.4) ---

BODY = (
    "Els dispositius connectats ocupen cada cop més espais de la vida quotidiana."
    "\n\nEls analistes coincideixen que el creixement ve dels serveis."
)
DETAIL_ROW = {**ROWS[1], "body": BODY}


def test_detail_missing_header_returns_401(client):
    response = client.get(f"{ENDPOINT}/26")

    assert response.status_code == 401


def test_detail_returns_the_headline_fields_and_the_body(client, make_token, fake_news):
    """Els mateixos camps que cada titular de GET /news, més el cos."""
    fake_news(rows=[DETAIL_ROW])
    today = datetime.now(UTC).date()

    response = get(client, make_token, f"{ENDPOINT}/26")

    assert response.status_code == 200
    assert response.json() == {
        "id": 26,
        "title": ROWS[1]["title"],
        "sector": "cripto",
        "image_key": "cripto",
        "date": (today - timedelta(days=3)).isoformat(),
        "asset": BITCOIN,
        "body": BODY,
    }


def test_detail_reads_one_headline_by_id(client, make_token, fake_news):
    """Una sola consulta: les columnes de GET /news més body, filtrada per l'id."""
    fake = fake_news(rows=[DETAIL_ROW])

    get(client, make_token, f"{ENDPOINT}/26")

    assert fake.calls == [
        ("table", "asset_news"),
        ("select", NEWS_DETAIL_COLUMNS),
        ("eq", "id", 26),
    ]
    assert NEWS_DETAIL_COLUMNS == f"{NEWS_COLUMNS}, body"


def test_detail_of_a_missing_headline_returns_404(client, make_token, fake_news):
    fake_news(rows=[])

    response = get(client, make_token, f"{ENDPOINT}/999")

    assert response.status_code == 404
    assert response.json()["detail"] == NEWS_NOT_FOUND


def test_detail_postgrest_error_returns_500(client, make_token, fake_news):
    fake_news(error=PostgrestAPIError({"message": "boom", "code": "42501"}))

    response = get(client, make_token, f"{ENDPOINT}/26")

    assert response.status_code == 500
    assert response.json()["detail"] == NEWS_DETAIL_ERROR


@pytest.mark.parametrize("news_id", ["abc", "0", "-1", str(MAX_BIGINT + 1)])
def test_detail_with_an_invalid_id_returns_422_without_querying(
    client, make_token, fake_news, news_id
):
    """Un id que no és un bigint positiu no arriba a PostgREST."""
    fake = fake_news(rows=[DETAIL_ROW])

    response = get(client, make_token, f"{ENDPOINT}/{news_id}")

    assert response.status_code == 422
    assert fake.calls == []
