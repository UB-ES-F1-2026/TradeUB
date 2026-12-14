"""Contract tests for the US7.2 movement-history view migration."""

import re
from pathlib import Path

MIGRATION = (
    Path(__file__).parents[3]
    / "supabase"
    / "migrations"
    / "20261206120000_movement_filters.sql"
)


def load_sql() -> str:
    text = MIGRATION.read_text(encoding="utf-8").lower()
    text = re.sub(r"--[^\n]*", "", text)
    return re.sub(r"\s+", " ", text)


def test_recreates_history_view_when_adding_asset_id():
    sql = load_sql()

    assert "drop view if exists public.account_history" in sql
    assert "create view public.account_history with (security_invoker = true)" in sql
    assert "o.asset_id" in sql
    assert "o.status" in sql


def test_history_view_keeps_authenticated_read_access():
    sql = load_sql()

    assert "revoke all on public.account_history from public, anon" in sql
    assert (
        "grant select on public.account_history to authenticated, service_role" in sql
    )
