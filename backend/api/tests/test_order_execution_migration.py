"""Contract tests for the order execution migration (US6.6, #203).

These tests check the migration text: the next market opening, the shared
execution of a buy and a sell, and that buy_asset and sell_asset use it. The
behaviour against Postgres is tested in supabase/tests/. Comments are stripped
first so that words in them cannot make an assertion pass or fail.
"""

import re
from pathlib import Path

MIGRATIONS_DIR = Path(__file__).parents[3] / "supabase" / "migrations"
EXECUTION_SQL = next(MIGRATIONS_DIR.glob("*_order_execution.sql"))


def load_sql() -> str:
    text = EXECUTION_SQL.read_text(encoding="utf-8").lower()
    text = re.sub(r"--[^\n]*", "", text)
    return re.sub(r"\s+", " ", text)


def function(sql: str, name: str) -> str:
    match = re.search(rf"create or replace function public\.{name}\(.*?\$\$;", sql)
    assert match, name
    return match.group(0)


def test_next_opening_is_the_start_of_the_next_market_session():
    body = function(load_sql(), "next_market_open")

    # One session is 55,800 seconds of the market clock (7:30-23:00)
    assert (
        "public.market_time((floor(public.market_seconds(p_after) / 55800.0)::bigint + 1) * 55800)" in body
    )
    # Crypto always trades
    assert "when p_asset_type = 'cripto' then p_after" in body


def test_buy_execution_charges_and_updates_the_position():
    body = function(load_sql(), "apply_buy")

    assert "v_commission := least(ceil(v_cost) / 100, 1.00)" in body
    assert "public.process_cash_movement( p_user_id, 'compra', -v_total, p_movement_id => p_movement_id )" in body
    assert "avg_price = (p.units * p.avg_price + v_total) / (p.units + excluded.units)" in body
    # It does not save the order: each caller does
    assert "insert into public.orders" not in body


def test_sell_execution_pays_and_reduces_the_position():
    body = function(load_sql(), "apply_sell")

    assert "v_commission := least(ceil(v_amount) / 100, 1.00)" in body
    assert "public.process_cash_movement( p_user_id, 'venda', v_net, p_movement_id => p_movement_id )" in body
    assert "if v_held = p_units then delete from public.positions" in body
    assert "errcode = 'p0005'" in body
    assert "insert into public.orders" not in body


def test_buy_and_sell_execute_through_the_shared_functions():
    sql = load_sql()

    buy = function(sql, "buy_asset")
    sell = function(sql, "sell_asset")
    assert "v_result := public.apply_buy(p_user_id, p_asset_id, p_units, v_price, v_movement_id)" in buy
    assert "v_result := public.apply_sell(p_user_id, p_asset_id, p_units, v_price, v_movement_id)" in sell
    # The execution logic is no longer repeated in them
    assert "insert into public.positions" not in buy
    assert "delete from public.positions" not in sell


def test_only_service_role_can_execute():
    sql = load_sql()

    for signature in (
        "public.next_market_open(text, timestamptz)",
        "public.apply_buy(uuid, bigint, numeric, numeric, uuid)",
        "public.apply_sell(uuid, bigint, numeric, numeric, uuid)",
        "public.buy_asset(uuid, bigint, numeric, uuid)",
        "public.sell_asset(uuid, bigint, numeric, uuid)",
    ):
        assert f"revoke all on function {signature} from public, anon, authenticated" in sql
        assert f"grant execute on function {signature} to service_role" in sql


def test_sql_runner_does_not_skip_the_migration():
    # supabase/tests/run.sh skips every migration whose text mentions that table
    assert "profiles" not in EXECUTION_SQL.read_text(encoding="utf-8")
