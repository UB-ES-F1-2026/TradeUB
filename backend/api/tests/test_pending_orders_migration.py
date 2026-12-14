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
    match = re.search(
        rf"add constraint {name} check \((.*?)\)(?:,| ;|;) (?:drop|$|create)", sql
    )
    assert match, name
    return match.group(1).strip()


def test_orders_admit_pending_and_rejected():
    sql = load_sql()

    assert "drop constraint if exists orders_status_check" in sql
    assert (
        "add constraint orders_status_check check (status in ('executada', 'pendent', 'rebutjada'))"
        in sql
    )


def test_amounts_are_empty_until_execution():
    sql = load_sql()

    for column in ("price", "amount", "commission", "total"):
        assert f"alter column {column} drop not null" in sql


def test_reservation_and_idempotency_key_columns():
    sql = load_sql()

    assert "add column if not exists reserved_amount numeric(14, 2)" in sql
    assert "add column if not exists idempotency_key uuid" in sql
    assert (
        "add constraint orders_idempotency_key_unique unique (user_id, idempotency_key)"
        in sql
    )


def test_executed_order_has_price_amounts_and_movement():
    check = constraint(load_sql(), "orders_executed_check")

    assert check.startswith("status <> 'executada' or")
    for column in (
        "price",
        "amount",
        "commission",
        "total",
        "executed_at",
        "cash_movement_id",
    ):
        assert f"{column} is not null" in check
    assert "rejection_reason is null" in check


def test_pending_order_has_no_execution_and_buys_reserve():
    check = constraint(load_sql(), "orders_pending_check")

    assert check.startswith("status <> 'pendent' or")
    for column in (
        "price",
        "amount",
        "commission",
        "total",
        "executed_at",
        "cash_movement_id",
        "rejection_reason",
    ):
        assert f"{column} is null" in check
    # Without "is not null", a null reservation would make the check null, and Postgres accepts a null check
    assert (
        "(side = 'compra' and reserved_amount is not null and reserved_amount > 0)"
        in check
    )
    assert "or (side = 'venda' and reserved_amount is null)" in check


def test_rejected_order_has_a_reason_and_no_movement():
    check = constraint(load_sql(), "orders_rejected_check")

    assert check.startswith("status <> 'rebutjada' or")
    assert "rejection_reason is not null" in check
    assert "executed_at is null" in check
    assert "cash_movement_id is null" in check


def test_pending_orders_are_indexed():
    sql = load_sql()

    assert (
        "create index if not exists orders_user_pending_idx on public.orders (user_id, created_at) where status = 'pendent'"
        in sql
    )


def test_sql_runner_does_not_skip_the_migration():
    # supabase/tests/run.sh skips every migration whose text mentions that table
    assert "profiles" not in PENDING_SQL.read_text(encoding="utf-8")


def function(sql: str, name: str) -> str:
    match = re.search(rf"create or replace function public\.{name}\(.*?\$\$;", sql)
    assert match, name
    return match.group(0)


def test_cash_movements_use_the_available_balance():
    body = function(load_sql(), "process_cash_movement")

    assert (
        "select coalesce(sum(reserved_amount), 0) into v_reserved from public.orders "
        "where user_id = p_user_id and status = 'pendent'" in body
    )
    assert "if p_amount < 0 and v_new_balance - v_reserved < 0 then" in body
    assert "errcode = 'p0003'" in body
    # Reservations are read after locking the account
    assert body.index("for update") < body.index("into v_reserved")


def test_buy_with_market_closed_reserves_and_stays_pending():
    body = function(load_sql(), "buy_asset")
    pending = body[body.index("if not public.market_is_open(v_type) then") :]

    assert "if v_balance - v_reserved < v_total then" in pending
    assert (
        "insert into public.orders ( user_id, asset_id, side, status, units, reserved_amount, estimated_price, "
        "estimated_total, idempotency_key ) "
        "values (p_user_id, p_asset_id, 'compra', 'pendent', p_units, v_total, v_price, v_total, p_idempotency_key)"
        in pending
    )
    # The pending branch returns before any cash movement or position change
    branch = pending[
        : pending.index("end if; v_balance := public.process_cash_movement(")
    ]
    assert "process_cash_movement" not in branch
    assert "public.positions as p" not in branch
    assert "'status', 'pendent'" in branch
    assert "'status', 'executada'" in body


def test_sell_counts_only_free_units_and_stays_pending():
    body = function(load_sql(), "sell_asset")

    assert (
        "select coalesce(sum(units), 0) into v_pending_units from public.orders where user_id = p_user_id "
        "and asset_id = p_asset_id and side = 'venda' and status = 'pendent'" in body
    )
    # The free-units check comes before both branches, so it also applies with the market open
    assert body.index("if v_free < p_units then") < body.index(
        "if not public.market_is_open(v_type) then"
    )
    assert (
        "insert into public.orders (user_id, asset_id, side, status, units, estimated_price, estimated_total, "
        "idempotency_key) values (p_user_id, p_asset_id, 'venda', 'pendent', p_units, v_price, v_net, "
        "p_idempotency_key)" in body
    )
    assert "'status', 'pendent'" in body
    assert "'status', 'executada'" in body


def test_pending_orders_still_reject_another_users_token():
    sql = load_sql()

    for name in ("buy_asset", "sell_asset"):
        body = function(sql, name)
        check = "if auth.role() <> 'service_role' and auth.uid() is distinct from p_user_id then"
        assert check in body, name
        # Before the market check, so the pending branch cannot skip it
        assert body.index(check) < body.index(
            "if not public.market_is_open(v_type) then"
        ), name
        assert "errcode = '42501'" in body, name


def test_only_service_role_can_buy_and_sell():
    sql = load_sql()

    for signature in (
        "public.buy_asset(uuid, bigint, numeric, uuid)",
        "public.sell_asset(uuid, bigint, numeric, uuid)",
    ):
        assert (
            f"revoke all on function {signature} from public, anon, authenticated"
            in sql
        )
        assert f"grant execute on function {signature} to service_role" in sql


def test_old_three_argument_signatures_are_dropped():
    sql = load_sql()

    for name in ("buy_asset", "sell_asset"):
        drop = f"drop function if exists public.{name}(uuid, bigint, numeric);"
        assert drop in sql, name
        assert sql.index(drop) < sql.index(
            f"create or replace function public.{name}("
        ), name


def test_idempotency_key_is_optional_and_saved():
    sql = load_sql()

    for name, side in (("buy_asset", "compra"), ("sell_asset", "venda")):
        body = function(sql, name)
        assert "p_idempotency_key uuid default null" in body, name
        # Saved on both the pending and the executed order
        assert (
            len(re.findall(r"p_idempotency_key ?\) returning id into v_order_id", body))
            == 2
        ), name
        assert (
            f"if v_existing.side <> '{side}' or v_existing.asset_id <> p_asset_id or v_existing.units <> p_units then"
            in body
        ), name


def test_repeated_key_returns_the_same_order_after_locking_the_account():
    sql = load_sql()

    for name in ("buy_asset", "sell_asset"):
        body = function(sql, name)
        lock = "from public.accounts where user_id = p_user_id for update"
        lookup = "where user_id = p_user_id and idempotency_key = p_idempotency_key"
        assert body.index(lock) < body.index(lookup), name
        # The replay returns before pricing, reserving or moving any money
        replay = body[body.index(lookup) : body.index("'replayed', true")]
        assert "insert into public.orders" not in replay, name
        assert "process_cash_movement" not in replay, name
        assert "'order_id', v_existing.id" in body, name
        assert "errcode = 'p0006'" in body, name


def test_pending_orders_save_the_estimate():
    sql = load_sql()

    assert "add column if not exists estimated_price numeric(18, 6)" in sql
    assert "add column if not exists estimated_total numeric(14, 2)" in sql
    assert (
        "and estimated_price is not null and estimated_total is not null"
        in constraint(sql, "orders_pending_check")
    )
    assert (
        "'compra', 'pendent', p_units, v_total, v_price, v_total, p_idempotency_key"
        in function(sql, "buy_asset")
    )
    assert "'venda', 'pendent', p_units, v_price, v_net, p_idempotency_key" in function(
        sql, "sell_asset"
    )


def test_history_view_joins_movements_and_orders_without_movement():
    sql = load_sql()
    view = sql[sql.index("create or replace view public.account_history") :]

    assert view.startswith(
        "create or replace view public.account_history with (security_invoker = true)"
    )
    assert (
        "from public.cash_movements as m left join public.orders as o on o.cash_movement_id = m.id"
        in view
    )
    assert "'executada'::text as status" in view
    assert "union all" in view
    # Orders without movement: estimated total with the sign of a movement and no balance
    assert (
        "case when o.side = 'compra' then -o.estimated_total else o.estimated_total end"
        in view
    )
    assert "null::numeric" in view
    assert "o.status = 'pendent'" in view
    assert "where o.cash_movement_id is null" in view


def test_history_view_is_read_with_the_user_client():
    sql = load_sql()

    assert "revoke all on public.account_history from public, anon" in sql
    assert (
        "grant select on public.account_history to authenticated, service_role" in sql
    )
