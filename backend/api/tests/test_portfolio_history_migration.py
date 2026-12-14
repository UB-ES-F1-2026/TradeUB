"""Contractes de la migració de l'historial de la cartera."""

import re
from pathlib import Path

MIGRATION = (
    Path(__file__).parents[3]
    / "supabase"
    / "migrations"
    / "20261213130000_portfolio_history.sql"
)
FUTURE_PRICE_MIGRATION = MIGRATION.with_name(
    "20261214120000_portfolio_history_future_price_guard.sql"
)
DAY_STEP_MIGRATION = MIGRATION.with_name(
    "20261214130000_portfolio_history_day_step.sql"
)


def load_sql(migration: Path = MIGRATION) -> str:
    text = migration.read_text(encoding="utf-8").lower()
    text = re.sub(r"--[^\n]*", "", text)
    return re.sub(r"\s+", " ", text)


def test_portfolio_history_uses_security_invoker_and_rls_sources():
    sql = load_sql()

    assert "create or replace function public.portfolio_history(p_range text)" in sql
    assert "returns table (at timestamptz, value numeric)" in sql
    assert "security invoker" in sql
    assert "from public.orders as o" in sql
    assert "from public.positions as p" in sql
    assert "o.status = 'executada'" in sql
    assert "o.executed_at > series.point_at" in sql
    assert re.search(
        r"public\.portfolio_history_asset_price\s*\(\s*portfolio_assets\.asset_id\s*,"
        r"\s*series\.point_at\s*\)",
        sql,
    )
    assert "select public.asset_price(p_asset_id, p_at)" in sql
    assert (
        "grant execute on function public.portfolio_history(text) to authenticated"
        in sql
    )


def test_migration_only_changes_function_permissions_and_definitions():
    sql = load_sql()

    assert "create table" not in sql
    assert "alter table" not in sql
    assert (
        "grant execute on function public.portfolio_history_asset_price(bigint, timestamptz)"
        in sql
    )
    assert (
        "grant execute on function public.crypto_seconds(timestamptz) to authenticated"
        not in sql
    )


def test_portfolio_history_price_helper_rejects_future_timestamps():
    sql = load_sql(FUTURE_PRICE_MIGRATION)

    assert "create or replace function public.portfolio_history_asset_price(" in sql
    assert "security definer" in sql
    assert "p_at is null or p_at > now()" in sql
    assert "return null" in sql


def portfolio_history_definition(sql: str) -> str:
    start = sql.index("create or replace function public.portfolio_history(")
    return sql[start : sql.index("$$;", start)]


def test_day_step_migration_only_changes_the_step_of_the_day_range():
    original = portfolio_history_definition(load_sql())
    current = portfolio_history_definition(load_sql(DAY_STEP_MIGRATION))

    assert original.count("interval '1 minute'") == 1
    assert current == original.replace("interval '1 minute'", "interval '2 minutes'")
