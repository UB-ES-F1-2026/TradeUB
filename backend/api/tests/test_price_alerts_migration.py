"""Contract tests for the price alerts migration (US15.1, #298).

These tests check the migration text: the table, its RLS, the check that
fires the alerts, its notice and the pg_cron job. The behaviour against
Postgres is tested in supabase/tests/price_alerts.test.sql. Comments are
stripped first so that words in them cannot make an assertion pass or fail.
"""

import re
from pathlib import Path

MIGRATIONS_DIR = Path(__file__).parents[3] / "supabase" / "migrations"
ALERTS_SQL = next(MIGRATIONS_DIR.glob("*_price_alerts.sql"))
NOTIFICATIONS_SQL = next(MIGRATIONS_DIR.glob("*_notifications.sql"))
PRICE_NOISE_SQL = next(MIGRATIONS_DIR.glob("*_asset_price_noise.sql"))


def load_sql(path: Path) -> str:
    text = path.read_text(encoding="utf-8").lower()
    text = re.sub(r"--[^\n]*", "", text)
    return re.sub(r"\s+", " ", text)


def function_body(sql: str, name: str) -> str:
    body = re.search(rf"create or replace function public\.{name}\(.*?\$\$;", sql)
    assert body, name
    return body.group(0)


def test_runs_after_the_notifications_and_the_last_price_formula():
    assert NOTIFICATIONS_SQL.name < ALERTS_SQL.name
    assert PRICE_NOISE_SQL.name < ALERTS_SQL.name


def test_table_has_the_columns_of_the_issue():
    sql = load_sql(ALERTS_SQL)

    assert "create table if not exists public.price_alerts" in sql
    assert "user_id uuid not null references auth.users (id) on delete cascade" in sql
    assert "asset_id bigint not null references public.assets (id)" in sql
    assert "target_price numeric(12, 2) not null" in sql
    assert "created_at timestamptz not null default now()" in sql
    assert "triggered_at timestamptz," in sql
    assert "check (target_price > 0)" in sql
    assert "check (direction in ('puja', 'baixa'))" in sql


def test_client_can_only_read_its_own_alerts():
    sql = load_sql(ALERTS_SQL)

    assert "alter table public.price_alerts enable row level security" in sql
    assert (
        "revoke insert, update, delete on public.price_alerts from anon, authenticated"
        in sql
    )
    assert (
        "on public.price_alerts for select to authenticated "
        "using ((select auth.uid()) = user_id)"
    ) in sql
    assert not re.search(r"on public\.price_alerts for (insert|update|delete|all)", sql)


def test_notifications_accept_the_price_alert_kind_with_its_alert():
    sql = load_sql(ALERTS_SQL)

    assert (
        "add column if not exists price_alert_id uuid "
        "references public.price_alerts (id) on delete cascade"
    ) in sql
    assert (
        "kind in ( 'ordre_executada', 'ordre_rebutjada', 'ordre_cancellada', "
        "'contrasenya_canviada', 'pin_canviat', 'alerta_preu' )"
    ) in sql
    assert "(kind = 'alerta_preu') = (price_alert_id is not null)" in sql
    assert (
        "create unique index if not exists notifications_price_alert_id_key "
        "on public.notifications (price_alert_id) where price_alert_id is not null"
    ) in sql


def test_notice_is_created_once_when_the_alert_fires():
    sql = load_sql(ALERTS_SQL)

    assert (
        "create trigger price_alerts_notify_triggered after update of triggered_at "
        "on public.price_alerts for each row when "
        "(old.triggered_at is null and new.triggered_at is not null) "
        "execute function public.notify_price_alert()"
    ) in sql
    body = function_body(sql, "notify_price_alert")
    assert "security definer" in body
    assert "set search_path = ''" in body
    assert "values (new.user_id, 'alerta_preu', new.id)" in body
    assert (
        "on conflict (price_alert_id) where price_alert_id is not null do nothing"
        in body
    )


def test_check_fires_active_alerts_that_reach_the_target_now():
    sql = load_sql(ALERTS_SQL)
    body = function_body(sql, "check_price_alerts")

    assert "security definer" in body
    assert "set search_path = ''" in body
    assert "public.asset_price(a.asset_id, now())" in body
    assert "set triggered_at = now()" in body
    assert "pa.triggered_at is null" in body
    assert "(pa.direction = 'puja' and p.price >= pa.target_price)" in body
    assert "(pa.direction = 'baixa' and p.price <= pa.target_price)" in body


def test_only_the_backend_and_pg_cron_run_the_functions():
    sql = load_sql(ALERTS_SQL)

    assert (
        "revoke all on function public.check_price_alerts() from public, anon, authenticated"
        in sql
    )
    assert (
        "grant execute on function public.check_price_alerts() to service_role" in sql
    )
    assert (
        "revoke all on function public.notify_price_alert() from public, anon, authenticated"
        in sql
    )


def test_pg_cron_checks_the_alerts_every_minute_if_enabled():
    sql = load_sql(ALERTS_SQL)

    assert (
        "if exists (select 1 from pg_extension where extname = 'pg_cron') then" in sql
    )
    assert (
        "cron.schedule('check-price-alerts', '* * * * *', "
        "'select public.check_price_alerts()')"
    ) in sql
