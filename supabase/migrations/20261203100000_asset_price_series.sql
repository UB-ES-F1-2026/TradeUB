-- US10.2 (#206): sèrie històrica del motor de preus simulat.
-- Aquesta migració va després de US5.6 (i de l'extensió de cripto de US5.7).

create or replace function public.asset_price_series(
    p_asset_id bigint,
    p_from timestamptz,
    p_to timestamptz,
    p_step interval
)
returns table (at timestamptz, price numeric)
language sql
stable
set search_path = ''
as $$
    with series as (
        -- A daily series must follow calendar days in Madrid. Stepping a
        -- timestamptz by 24 hours would drift by one hour at DST changes.
        select point_at
        from generate_series(p_from, p_to, p_step) as regular(point_at)
        where p_step <> interval '1 day'

        union all

        select ((from_day + day_index * interval '1 day')::date + time '22:59:59')
            at time zone 'Europe/Madrid'
        from (
            select
                (p_from at time zone 'Europe/Madrid')::date as from_day,
                (p_to at time zone 'Europe/Madrid')::date as to_day
        ) as bounds
        cross join lateral generate_series(0, bounds.to_day - bounds.from_day) as days(day_index)
        where p_step = interval '1 day'
    )
    select series.point_at, public.asset_price(p_asset_id, series.point_at)
    from series
    where series.point_at <= p_to
      and exists (
          select 1
          from public.assets as asset
          where asset.id = p_asset_id
            and (asset.type = 'cripto' or public.market_is_open(asset.type, series.point_at))
      )
    order by series.point_at;
$$;

revoke all on function public.asset_price_series(bigint, timestamptz, timestamptz, interval)
    from public, anon, authenticated;
grant execute on function public.asset_price_series(bigint, timestamptz, timestamptz, interval)
    to service_role;
