"""Contract tests for the pending orders migration (US6.6, #202).

These tests check the migration text: the new order states, the amounts that
stay empty until execution, the reservation, the idempotency key, the checks
for each state and the index of pending orders. The behaviour against Postgres
is tested in supabase/tests/. Comments are stripped first so that words in them
cannot make an assertion pass or fail.
"""

import re
from pathlib import Path

MIGRATIONS_DIR = Path(__file__).parents[3] / "supabase" / "migrations"
PENDING_SQL = next(MIGRATIONS_DIR.glob("*_pending_orders.sql"))


def load_sql() -> str:
    text = PENDING_SQL.read_text(encoding="utf-8").lower()
    text = re.sub(r"--[^\n]*", "", text)
    return re.sub(r"\s+", " ", text)


def constraint(sql: str, name: str) -> str:
    match = re.search(rf"add constraint {name} check \((.*?)\)(?:,| ;|;) (?:drop|$|create)", sql)
    assert match, name
    return match.group(1).strip()


def test_orders_admit_pending_and_rejected():
    sql = load_sql()

    assert "drop constraint if exists orders_status_check" in sql
    assert "add constraint orders_status_check check (status in ('executada', 'pendent', 'rebutjada'))" in sql


def test_amounts_are_empty_until_execution():
    sql = load_sql()

    for column in ("price", "amount", "commission", "total"):
        assert f"alter column {column} drop not null" in sql


def test_reservation_and_idempotency_key_columns():
    sql = load_sql()

    assert "add column if not exists reserved_amount numeric(14, 2)" in sql
    assert "add column if not exists idempotency_key uuid" in sql
    assert "add constraint orders_idempotency_key_unique unique (user_id, idempotency_key)" in sql


def test_executed_order_has_price_amounts_and_movement():
    check = constraint(load_sql(), "orders_executed_check")

    assert check.startswith("status <> 'executada' or")
    for column in ("price", "amount", "commission", "total", "executed_at", "cash_movement_id"):
        assert f"{column} is not null" in check
    assert "rejection_reason is null" in check


def test_pending_order_has_no_execution_and_buys_reserve():
    check = constraint(load_sql(), "orders_pending_check")

    assert check.startswith("status <> 'pendent' or")
    for column in ("price", "amount", "commission", "total", "executed_at", "cash_movement_id", "rejection_reason"):
        assert f"{column} is null" in check
    # Without "is not null", a null reservation would make the check null, and Postgres accepts a null check
    assert "(side = 'compra' and reserved_amount is not null and reserved_amount > 0)" in check
    assert "or (side = 'venda' and reserved_amount is null)" in check


def test_rejected_order_has_a_reason_and_no_movement():
    check = constraint(load_sql(), "orders_rejected_check")

    assert check.startswith("status <> 'rebutjada' or")
    assert "rejection_reason is not null" in check
    assert "executed_at is null" in check
    assert "cash_movement_id is null" in check


def test_pending_orders_are_indexed():
    sql = load_sql()

    assert "create index if not exists orders_user_pending_idx on public.orders (user_id, created_at) where status = 'pendent'" in sql


def test_sql_runner_does_not_skip_the_migration():
    # supabase/tests/run.sh skips every migration whose text mentions that table
    assert "profiles" not in PENDING_SQL.read_text(encoding="utf-8")
