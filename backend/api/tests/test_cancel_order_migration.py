"""Contract tests for the cancel order migration (US6.7, #210).

These tests check the migration text: the 'cancellada' state and its check, and
cancel_order. The behaviour against Postgres is tested in
supabase/tests/cancel_order.test.sql. Comments are stripped first so that words
in them cannot make an assertion pass or fail.
"""

import re
from pathlib import Path

MIGRATIONS_DIR = Path(__file__).parents[3] / "supabase" / "migrations"
CANCEL_SQL = next(MIGRATIONS_DIR.glob("*_cancel_order.sql"))


def load_sql() -> str:
    text = CANCEL_SQL.read_text(encoding="utf-8").lower()
    text = re.sub(r"--[^\n]*", "", text)
    return re.sub(r"\s+", " ", text)


def function_body() -> str:
    sql = load_sql()
    match = re.search(r"create or replace function public\.cancel_order\(.*?\$\$;", sql)
    assert match
    return match.group(0)


def test_orders_admit_the_cancelled_state():
    sql = load_sql()

    assert (
        "add constraint orders_status_check check (status in ('executada', 'pendent', 'rebutjada', 'cancellada'))"
        in sql
    )
    assert (
        "add constraint orders_cancelled_check check ( status <> 'cancellada' or "
        "(executed_at is null and cash_movement_id is null and rejection_reason is null) )"
        in sql
    )


def test_only_the_users_pending_order_is_cancelled_after_locking_account_and_order():
    body = function_body()

    token = "if auth.role() <> 'service_role' and auth.uid() is distinct from p_user_id then"
    account = "perform 1 from public.accounts where user_id = p_user_id for update"
    order = "where id = p_order_id and user_id = p_user_id for update"
    assert body.index(token) < body.index(account) < body.index(order)
    assert "errcode = 'p0007'" in body
    assert "if v_status <> 'pendent' then" in body
    assert "errcode = 'p0008'" in body
    assert "set status = 'cancellada'" in body


def test_only_service_role_can_cancel():
    sql = load_sql()

    assert (
        "revoke all on function public.cancel_order(uuid, uuid) from public, anon, authenticated"
        in sql
    )
    assert (
        "grant execute on function public.cancel_order(uuid, uuid) to service_role"
        in sql
    )


def test_sql_runner_does_not_skip_the_migration():
    # supabase/tests/run.sh skips every migration whose text mentions that table
    assert "profiles" not in CANCEL_SQL.read_text(encoding="utf-8")
