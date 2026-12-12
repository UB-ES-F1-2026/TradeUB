"""Contract tests for the notifications migrations (US11.1, #225).

These tests check the migration text: the table, its RLS and the triggers that
create the notices. The behaviour against Postgres is tested in
supabase/tests/notifications.test.sql, except for the PIN trigger, whose table
the SQL runner does not create. Comments are stripped first so that words in
them cannot make an assertion pass or fail.
"""

import re
from pathlib import Path

MIGRATIONS_DIR = Path(__file__).parents[3] / "supabase" / "migrations"
NOTIFICATIONS_SQL = next(MIGRATIONS_DIR.glob("*_notifications.sql"))
PIN_SQL = next(MIGRATIONS_DIR.glob("*_notifications_pin.sql"))
CANCEL_SQL = next(MIGRATIONS_DIR.glob("*_cancel_order.sql"))


def load_sql(path: Path) -> str:
    text = path.read_text(encoding="utf-8").lower()
    text = re.sub(r"--[^\n]*", "", text)
    return re.sub(r"\s+", " ", text)


def test_runs_after_the_cancelled_state():
    assert CANCEL_SQL.name < NOTIFICATIONS_SQL.name < PIN_SQL.name


def test_table_has_the_kinds_and_the_order_only_on_order_notices():
    sql = load_sql(NOTIFICATIONS_SQL)

    assert "create table if not exists public.notifications" in sql
    assert "user_id uuid not null references auth.users (id) on delete cascade" in sql
    assert "order_id uuid references public.orders (id)" in sql
    assert "read_at timestamptz," in sql
    assert (
        "kind in ('ordre_executada', 'ordre_rebutjada', 'ordre_cancellada', "
        "'contrasenya_canviada', 'pin_canviat')"
    ) in sql
    assert (
        "(kind in ('ordre_executada', 'ordre_rebutjada', 'ordre_cancellada')) = (order_id is not null)"
        in sql
    )


def test_client_can_only_read_its_own_notices():
    sql = load_sql(NOTIFICATIONS_SQL)

    assert "alter table public.notifications enable row level security" in sql
    assert (
        "revoke insert, update, delete on public.notifications from anon, authenticated"
        in sql
    )
    assert (
        "on public.notifications for select to authenticated using ((select auth.uid()) = user_id)"
        in sql
    )
    assert not re.search(
        r"on public\.notifications for (insert|update|delete|all)", sql
    )


def test_order_trigger_is_deferred_until_the_order_is_resolved():
    sql = load_sql(NOTIFICATIONS_SQL)

    # execute_due_orders marks a buy 'rebutjada' before 'executada' in the same
    # transaction: the trigger waits for the commit
    assert (
        "create constraint trigger orders_notify_status after update of status on public.orders "
        "deferrable initially deferred for each row when "
        "(old.status is distinct from new.status and new.status in ('executada', 'rebutjada', 'cancellada')) "
        "execute function public.notify_order_status()"
    ) in sql


def test_order_notice_only_for_the_final_status_and_once_per_order():
    sql = load_sql(NOTIFICATIONS_SQL)
    body = re.search(
        r"create or replace function public\.notify_order_status\(\).*?\$\$;", sql
    )
    assert body
    body = body.group(0)

    skip = "if (select status from public.orders where id = new.id) is distinct from new.status then return null;"
    assert body.index(skip) < body.index("insert into public.notifications")
    assert "on conflict (order_id) where order_id is not null do nothing" in body
    assert (
        "create unique index if not exists notifications_order_id_key "
        "on public.notifications (order_id) where order_id is not null"
    ) in sql


def test_password_trigger_fires_only_when_an_existing_password_changes():
    sql = load_sql(NOTIFICATIONS_SQL)

    assert (
        "after update of encrypted_password on auth.users for each row when "
        "( coalesce(old.encrypted_password, '') <> '' "
        "and old.encrypted_password is distinct from new.encrypted_password ) "
        "execute function public.notify_password_change()"
    ) in sql


def test_pin_trigger_fires_only_when_an_existing_pin_changes():
    sql = load_sql(PIN_SQL)

    assert (
        "after update of pin_hash on public.profile_pins for each row when "
        "(old.pin_hash is distinct from new.pin_hash) "
        "execute function public.notify_pin_change()"
    ) in sql
    assert (
        "insert into public.notifications (user_id, kind) values (new.user_id, 'pin_canviat')"
        in sql
    )
    assert "insert" not in sql.split("create trigger")[1]


def test_trigger_functions_are_security_definer_and_not_callable_by_clients():
    for path, function in (
        (NOTIFICATIONS_SQL, "notify_order_status"),
        (NOTIFICATIONS_SQL, "notify_password_change"),
        (PIN_SQL, "notify_pin_change"),
    ):
        sql = load_sql(path)
        body = re.search(
            rf"create or replace function public\.{function}\(\).*?\$\$;", sql
        )
        assert body, function
        assert "security definer set search_path = ''" in body.group(0)
        assert (
            f"revoke all on function public.{function}() from public, anon, authenticated"
            in sql
        )


def test_sql_runner_runs_the_table_migration_and_skips_the_pin_one():
    # supabase/tests/run.sh skips every migration whose text mentions profiles
    assert "profiles" not in NOTIFICATIONS_SQL.read_text(encoding="utf-8")
    assert "profiles" in PIN_SQL.read_text(encoding="utf-8")
