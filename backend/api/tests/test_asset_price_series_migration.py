"""Contractes SQL de la migració de l'històric de preus."""

from pathlib import Path

MIGRATION = (
    Path(__file__).parents[3]
    / "supabase"
    / "migrations"
    / "20261203100000_asset_price_series.sql"
)


def test_series_migration_uses_asset_price_and_market_filter():
    sql = MIGRATION.read_text(encoding="utf-8")

    assert "create or replace function public.asset_price_series(" in sql
    assert "p_step interval" in sql
    assert "generate_series(p_from, p_to, p_step)" in sql
    assert "p_step <> interval '1 day'" in sql
    assert "at time zone 'Europe/Madrid'" in sql
    assert "time '22:59:59'" in sql
    assert "public.asset_price(p_asset_id, series.point_at)" in sql
    assert (
        "asset.type = 'cripto' or public.market_is_open(asset.type, series.point_at)"
        in sql
    )
    assert "grant execute on function public.asset_price_series" in sql


def test_series_migration_does_not_modify_orders_or_assets():
    sql = MIGRATION.read_text(encoding="utf-8").lower()

    assert "alter table public.assets" not in sql
    assert "create table public.orders" not in sql
    assert "alter table public.orders" not in sql
