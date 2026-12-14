"""Contract tests for the simulated headlines migration (US17.2, #219) and
the headline bodies migration (US17.4, #296).

These tests check the migration text: the asset_news table, its RLS, the
seed and the bodies. The behaviour against Postgres is tested in
supabase/tests/asset_news.test.sql. Comments are stripped first so that words
in them cannot make an assertion pass or fail.
"""

import re
from pathlib import Path

MIGRATIONS_DIR = Path(__file__).parents[3] / "supabase" / "migrations"
NEWS_SQL = next(MIGRATIONS_DIR.glob("*_asset_news.sql"))
CATALOG_SQL = next(MIGRATIONS_DIR.glob("*_assets_catalog.sql"))
CRYPTO_SQL = next(MIGRATIONS_DIR.glob("*_crypto_assets.sql"))
BODY_SQL = next(MIGRATIONS_DIR.glob("*_asset_news_body.sql"))

SECTORS = "'tecnologia', 'semiconductors', 'consum', 'banca', 'energia', 'telecomunicacions', 'indexats', 'cripto'"
# ('TICKER', 'title', 'sector', days_ago) in the seed
SEED_ROW = re.compile(r"\('([a-z0-9]+)', '((?:[^']|'')+)', '([a-z]+)', (\d+)\)")


def load_sql(path: Path = NEWS_SQL, lower: bool = True) -> str:
    text = path.read_text(encoding="utf-8")
    text = text.lower() if lower else text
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


# --- Bodies (US17.4, #296) ---

# ( 'title', E'body' ) in the update, after collapsing the whitespace
BODY_ROW = re.compile(r"\( '((?:[^']|'')+)', [eE]'((?:[^']|'')+)' \)")
# Names of the catalog assets, and of their brands, that a body cannot mention.
# Tickers are checked apart, in capitals: "sol" and "meta" are Catalan words
BRANDS = re.compile(
    r"apple|microsoft|amazon|alphabet|google|nvidia|tesla|meta platforms|asml|lvmh"
    r"|inditex|santander|iberdrola|telefónica|ishares|vanguard|xtrackers|msci|ftse"
    r"|nasdaq|s&p|bitcoin|ethereum|litecoin|solana|binance"
)
SEASONS = re.compile(
    r"\b(nadal|estiu|hivern|primavera|tardor|gener|febrer|març|abril|maig|juny"
    r"|juliol|agost|setembre|octubre|novembre|desembre)\b"
)


def body_rows(lower: bool = True) -> list[tuple[str, str]]:
    return BODY_ROW.findall(load_sql(BODY_SQL, lower=lower))


def test_body_column_is_added_and_required_after_the_update():
    sql = load_sql(BODY_SQL)

    assert "alter table public.asset_news add column if not exists body text" in sql
    assert sql.index("update public.asset_news") < sql.index(
        "alter column body set not null"
    )
    assert "check (btrim(body) <> '')" in sql
    assert "where n.title = v.title" in sql


def test_every_headline_gets_exactly_one_body():
    headlines = [title for _, title, _, _ in SEED_ROW.findall(load_sql())]
    titles = [title for title, _ in body_rows()]

    assert len(titles) == len(set(titles))
    assert set(titles) == set(headlines)


def test_bodies_have_two_or_three_paragraphs():
    for title, body in body_rows():
        # In the E'' string the paragraphs are separated by \n\n
        paragraphs = body.split("\\n\\n")
        assert 2 <= len(paragraphs) <= 3, title
        assert all(paragraph.strip() for paragraph in paragraphs), title


def test_bodies_follow_the_content_rule():
    tickers = {ticker.upper() for ticker in catalog_tickers()}
    for (title, body), (_, raw_body) in zip(body_rows(), body_rows(lower=False)):
        # C3 of #219: no figures, percentages, amounts, results or prices
        assert not re.search(r"[0-9%€$]", body), title
        assert not re.search(r"resultat|benefici|cotitza|puja|baixa", body), title
        # No company or asset names, and no time of the year
        assert not BRANDS.search(body), title
        assert not tickers & set(re.findall(r"\b[A-Z0-9]{2,5}\b", raw_body)), title
        assert not SEASONS.search(body), title


def test_body_migration_can_run_again_and_is_not_skipped():
    sql = load_sql(BODY_SQL)

    assert "add column if not exists body" in sql
    assert "drop constraint if exists asset_news_body_not_empty" in sql
    assert "profiles" not in BODY_SQL.read_text(encoding="utf-8")
