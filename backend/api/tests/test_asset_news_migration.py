"""Contract tests for the simulated headlines migration (US17.2, #219).

These tests check the migration text: the asset_news table, its RLS and the
seed. The behaviour against Postgres is tested in
supabase/tests/asset_news.test.sql. Comments are stripped first so that words
in them cannot make an assertion pass or fail.
"""

import re
from pathlib import Path

MIGRATIONS_DIR = Path(__file__).parents[3] / "supabase" / "migrations"
NEWS_SQL = next(MIGRATIONS_DIR.glob("*_asset_news.sql"))
CATALOG_SQL = next(MIGRATIONS_DIR.glob("*_assets_catalog.sql"))
CRYPTO_SQL = next(MIGRATIONS_DIR.glob("*_crypto_assets.sql"))

SECTORS = "'tecnologia', 'semiconductors', 'consum', 'banca', 'energia', 'telecomunicacions', 'indexats', 'cripto'"
# ('TICKER', 'title', 'sector', days_ago) in the seed
SEED_ROW = re.compile(r"\('([a-z0-9]+)', '((?:[^']|'')+)', '([a-z]+)', (\d+)\)")


def load_sql(path: Path = NEWS_SQL) -> str:
    text = path.read_text(encoding="utf-8").lower()
    text = re.sub(r"--[^\n]*", "", text)
    return re.sub(r"\s+", " ", text)


def catalog_tickers() -> set[str]:
    stocks = re.findall(
        r"\('[^']+', '([a-z0-9]+)', '[a-z0-9]{12}'", load_sql(CATALOG_SQL)
    )
    cryptos = re.findall(r"\('[^']+', '([a-z]+)', null, 'cripto'", load_sql(CRYPTO_SQL))
    return set(stocks) | set(cryptos)


def test_table_has_the_contract_columns_and_checks():
    sql = load_sql()

    assert "create table if not exists public.asset_news" in sql
    assert (
        "asset_id bigint not null references public.assets (id) on delete cascade"
        in sql
    )
    assert "title text not null unique" in sql
    assert f"check ( sector in ({SECTORS}) )" in sql
    assert f"check ( image_key in ({SECTORS}) )" in sql
    assert "check (days_ago between 0 and 30)" in sql


def test_only_signed_in_users_can_read_and_nobody_writes_from_the_client():
    sql = load_sql()

    assert "alter table public.asset_news enable row level security" in sql
    assert "on public.asset_news for select to authenticated using (true)" in sql
    assert sql.count("create policy") == 1
    assert (
        "revoke insert, update, delete on public.asset_news from anon, authenticated"
        in sql
    )


def test_every_catalog_asset_has_a_headline():
    rows = SEED_ROW.findall(load_sql())

    assert 25 <= len(rows) <= 40
    assert {ticker for ticker, *_ in rows} == catalog_tickers()


def test_headlines_follow_the_content_rule():
    for ticker, title, sector, days_ago in SEED_ROW.findall(load_sql()):
        # C3: no figures, percentages, amounts or results of a company
        assert not re.search(r"[0-9%€$]", title), ticker
        assert not re.search(r"resultat|benefici|cotitza", title), ticker
        assert sector in SECTORS, ticker
        assert 0 <= int(days_ago) <= 30, ticker


def test_seed_can_run_again():
    sql = load_sql()

    assert "on conflict (title) do update set" in sql
    assert "join public.assets as a on a.ticker = v.ticker" in sql


def test_sql_runner_does_not_skip_the_migration():
    # supabase/tests/run.sh skips every migration whose text mentions that table
    assert "profiles" not in NEWS_SQL.read_text(encoding="utf-8")
