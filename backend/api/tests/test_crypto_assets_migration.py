"""Contract tests for the crypto assets migration (US5.7, #200).

These tests check the migration text: the 'cripto' type, the optional ISIN, the
seed of the five cryptocurrencies, the 24-hour schedule and clock, the unchanged
price formula and the quotes view. The behaviour against Postgres is tested in
supabase/tests/. Comments are stripped first so that words in them cannot make
an assertion pass or fail.
"""

import re
from pathlib import Path

MIGRATIONS_DIR = Path(__file__).parents[3] / "supabase" / "migrations"
CRYPTO_SQL = next(MIGRATIONS_DIR.glob("*_crypto_assets.sql"))
PRICES_SQL = next(MIGRATIONS_DIR.glob("*_asset_prices.sql"))

# From the noise to the rounding: everything in asset_price after choosing the clock
PRICE_FORMULA = re.compile(r"v_noise := .*?\)::numeric, 2\);")
QUOTES_COLUMNS = re.compile(
    r"create or replace view public\.asset_quotes .*? from public\.assets as a"
)
COLUMN_ALIAS = re.compile(r"(?:a\.|q\.)(\w+),|as (\w+)(?:,| from)")

CRYPTO_TICKERS = {"btc", "eth", "bnb", "ltc", "sol"}

# (name, ticker, isin, type, close_price_eur, daily_change_pct, price_date, volatility, drift)
SEED_ROW = re.compile(
    r"\('[^']+', '([a-z]+)', null, 'cripto', (\d+\.\d{2}), [-\d.]+, '[\d-]+', (0\.\d{4}), (0\.\d{4})\)"
)


def load_sql(path: Path = CRYPTO_SQL) -> str:
    text = path.read_text(encoding="utf-8").lower()
    text = re.sub(r"--[^\n]*", "", text)
    return re.sub(r"\s+", " ", text)


def test_type_admits_cripto_and_isin_is_optional():
    sql = load_sql()

    assert "drop constraint if exists assets_type_valid" in sql
    assert (
        "add constraint assets_type_valid check (type in ('accio', 'etf', 'cripto'))"
        in sql
    )
    assert "alter column isin drop not null" in sql


def test_seed_has_the_five_cryptos_without_isin():
    rows = SEED_ROW.findall(load_sql())

    assert {ticker for ticker, *_ in rows} == CRYPTO_TICKERS
    assert len(rows) == len(CRYPTO_TICKERS)


def test_cryptos_move_more_than_stocks_and_avoid_cent_prices():
    for ticker, price, volatility, drift in SEED_ROW.findall(load_sql()):
        # Stocks go up to 0.0092 and 0.05; the engine checks cap them at 0.05 and 0.2
        assert 0.015 <= float(volatility) <= 0.03, ticker
        assert 0.08 <= float(drift) <= 0.15, ticker
        # Prices are rounded to cents: a cheap asset would move in jumps of several percent
        assert float(price) >= 10, ticker


def test_seed_can_run_again():
    sql = load_sql()

    assert "on conflict (ticker) do update set" in sql
    for column in ("type", "isin", "close_price_eur", "volatility", "drift"):
        assert f"{column} = excluded.{column}" in sql


def test_sql_runner_does_not_skip_the_migration():
    # supabase/tests/run.sh skips every migration whose text mentions that table
    assert "profiles" not in CRYPTO_SQL.read_text(encoding="utf-8")


def test_crypto_market_is_always_open():
    sql = load_sql()

    assert (
        "create or replace function public.market_is_open(p_asset_type text, p_at timestamptz default now())"
        in sql
    )
    assert "when p_asset_type = 'cripto' then true" in sql
    # Stocks and ETFs keep their schedule
    assert "when p_asset_type in ('accio', 'etf') then" in sql
    assert "::time >= time '07:30'" in sql
    assert "::time < time '23:00'" in sql


def test_crypto_price_runs_on_real_seconds():
    sql = load_sql()

    assert (
        "extract(epoch from p_at - (timestamp '2026-01-05 00:00' at time zone 'europe/madrid'))"
        in sql
    )
    assert (
        "v_m := case when v_type = 'cripto' then public.crypto_seconds(p_at) "
        "else public.market_seconds(p_at) end" in sql
    )


def test_price_formula_is_unchanged_for_stocks():
    new_formula = PRICE_FORMULA.findall(load_sql())
    old_formula = PRICE_FORMULA.findall(load_sql(PRICES_SQL))

    assert len(new_formula) == len(old_formula) == 1
    assert new_formula == old_formula


def test_quotes_view_keeps_the_columns_in_order():
    def columns(sql):
        view = QUOTES_COLUMNS.search(sql).group(0)
        return [a or b for a, b in COLUMN_ALIAS.findall(view)]

    expected = [
        "id",
        "name",
        "ticker",
        "isin",
        "type",
        "price",
        "price_at",
        "daily_change_pct",
        "market_open",
    ]
    assert columns(load_sql(PRICES_SQL)) == expected
    assert columns(load_sql()) == expected


def test_crypto_quote_is_live_and_against_24_hours_ago():
    sql = load_sql()

    assert "when a.type = 'cripto' then date_trunc('second', now())" in sql
    assert (
        "when a.type = 'cripto' then public.asset_price(a.id, now() - interval '24 hours')"
        in sql
    )
    # Stocks and ETFs keep the previous session close
    assert (
        "else public.asset_price(a.id, public.market_time(floor(c.m / 55800.0)::bigint * 55800 - 1))"
        in sql
    )


def test_only_service_role_can_use_the_engine():
    sql = load_sql()

    for signature in (
        "public.market_is_open(text, timestamptz)",
        "public.crypto_seconds(timestamptz)",
        "public.asset_price(bigint, timestamptz)",
    ):
        assert (
            f"revoke all on function {signature} from public, anon, authenticated"
            in sql
        )
        assert f"grant execute on function {signature} to service_role" in sql
    assert "revoke all on public.asset_quotes from public, anon, authenticated" in sql
    assert "grant select on public.asset_quotes to service_role" in sql
