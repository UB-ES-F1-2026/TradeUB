-- Rendiment de l'evolució de la cartera (US8.6): un punt cada 2 minuts a 1D, en lloc d'un per minut.
--
-- L'E2E de rendiment va detectar que GET /account/portfolio-history passava dels 2 segons. A 1D hi havia 1.441 punts, i
-- PostgREST en retorna 1.000 com a màxim: el backend demanava dues pàgines, i cada pàgina torna a executar tota la
-- funció. Amb 721 punts (els mateixos que a 1M) n'hi ha prou amb una pàgina, i es calculen la meitat de preus.
--
-- Només canvia el pas de 1D respecte a 20261213130000_portfolio_history.sql. Els punts que queden tenen el mateix valor,
-- i la resta de rangs són iguals. No toca cap taula, i el backend desplegat hi funciona sense canvis.
--
-- La migració es pot tornar a executar.

create or replace function public.portfolio_history(p_range text)
returns table (at timestamptz, value numeric)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
    v_to timestamptz := now();
    v_from timestamptz;
    v_step interval;
begin
    case p_range
        when '1D' then
            v_from := v_to - interval '1 day';
            v_step := interval '2 minutes';
        when '1S' then
            v_from := v_to - interval '7 days';
            v_step := interval '15 minutes';
        when '1M' then
            v_from := v_to - interval '30 days';
            v_step := interval '1 hour';
        when '1A' then
            v_from := (((v_to - interval '365 days') at time zone 'Europe/Madrid')::date)::timestamp
                at time zone 'Europe/Madrid';
            v_step := interval '1 day';
        else
            raise exception 'Invalid portfolio history range'
                using errcode = '22023';
    end case;

    return query
    with first_order as (
        select min(o.executed_at) as at
        from public.orders as o
        where o.status = 'executada'
    ), bounds as (
        select greatest(v_from, first_order.at) as from_at
        from first_order
        where first_order.at is not null
    ), portfolio_assets as (
        select p.asset_id
        from public.positions as p

        union

        select o.asset_id
        from public.orders as o
        where o.status = 'executada'
    ), has_crypto as (
        select exists (
            select 1
            from portfolio_assets as pa
            join public.assets as a on a.id = pa.asset_id
            where a.type = 'cripto'
        ) as flag
    ), raw_series as (
        select regular.point_at
        from bounds
        cross join lateral generate_series(bounds.from_at, v_to, v_step) as regular(point_at)
        where v_step <> interval '1 day'

        union all

        select (days.from_day + offsets.day_index + time '22:59:59')
            at time zone 'Europe/Madrid'
        from bounds
        cross join has_crypto
        cross join lateral (
            select
                (bounds.from_at at time zone 'Europe/Madrid')::date as from_day,
                (v_to at time zone 'Europe/Madrid')::date as to_day
        ) as days
        cross join lateral generate_series(0, days.to_day - days.from_day)
            as offsets(day_index)
        where v_step = interval '1 day'
          and (days.from_day + offsets.day_index + time '22:59:59')
              at time zone 'Europe/Madrid' >= bounds.from_at
          and (days.from_day + offsets.day_index + time '22:59:59')
              at time zone 'Europe/Madrid' <= v_to
          and (
              has_crypto.flag
              or public.market_is_open(
                  'accio',
                  (days.from_day + offsets.day_index + time '22:59:59')
                      at time zone 'Europe/Madrid'
              )
          )
    ), series as (
        select point_at from raw_series

        union

        -- El mostreig diari no ha de retardar l'inici efectiu de l'historial.
        select bounds.from_at
        from bounds
        where v_step = interval '1 day'

        union

        -- Si encara no hi ha cap tancament diari, incloem també el valor actual.
        select v_to
        from bounds
        where v_step = interval '1 day'
          and not exists (select 1 from raw_series)
    )
    select
        series.point_at,
        round(
            coalesce(
                sum(
                    case
                        when coalesce(pos.units, 0) + changes.units_delta > 0 then
                            (coalesce(pos.units, 0) + changes.units_delta)
                            * public.portfolio_history_asset_price(
                                portfolio_assets.asset_id,
                                series.point_at
                            )
                        else 0::numeric
                    end
                ),
                0::numeric
            ),
            2
        )
    from series
    cross join portfolio_assets
    left join public.positions as pos
        on pos.asset_id = portfolio_assets.asset_id
    cross join lateral (
        select coalesce(
            sum(
                case
                    when o.side = 'compra' then -o.units
                    else o.units
                end
            ),
            0::numeric
        ) as units_delta
        from public.orders as o
        where o.asset_id = portfolio_assets.asset_id
          and o.status = 'executada'
          and o.executed_at > series.point_at
    ) as changes
    group by series.point_at
    order by series.point_at;
end;
$$;

revoke all on function public.portfolio_history(text) from public, anon, authenticated;
grant execute on function public.portfolio_history(text) to authenticated, service_role;
