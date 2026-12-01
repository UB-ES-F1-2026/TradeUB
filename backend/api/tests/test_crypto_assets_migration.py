"""Contract tests for the crypto assets migration (US5.7, #200).

These tests check the migration text: the 'cripto' type, the optional ISIN and
the seed of the five cryptocurrencies. The behaviour against Postgres is tested
in supabase/tests/. Comments are stripped first so that words in them cannot
make an assertion pass or fail.
"""

import re
from pathlib import Path

MIGRATIONS_DIR = Path(__file__).parents[3] / "supabase" / "migrations"
CRYPTO_SQL = next(MIGRATIONS_DIR.glob("*_crypto_assets.sql"))

CRYPTO_TICKERS = {"btc", "eth", "bnb", "ltc", "sol"}

# (name, ticker, isin, type, close_price_eur, daily_change_pct, price_date, volatility, drift)
SEED_ROW = re.compile(
    r"\('[^']+', '([a-z]+)', null, 'cripto', (\d+\.\d{2}), [-\d.]+, '[\d-]+', (0\.\d{4}), (0\.\d{4})\)"
)


def load_sql() -> str:
    text = CRYPTO_SQL.read_text(encoding="utf-8").lower()
    text = re.sub(r"--[^\n]*", "", text)
    return re.sub(r"\s+", " ", text)


def test_type_admits_cripto_and_isin_is_optional():
    sql = load_sql()

    assert "drop constraint if exists assets_type_valid" in sql
    assert "add constraint assets_type_valid check (type in ('accio', 'etf', 'cripto'))" in sql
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
