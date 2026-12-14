-- US5.7 (#200): criptomonedes al catàleg.
--
-- Afegeix el tipus 'cripto' i cinc criptomonedes al catàleg simulat del Technical Requirement 11. Com la resta
-- d'actius, els noms i els tickers són reals i el preu és simulat: close_price_eur és el preu d'ancoratge del motor
-- de preus (20261127120000_asset_prices.sql), no una cotització real.
--
-- Les criptomonedes cotitzen a tota hora (C2): market_is_open sempre és cert, asset_price les mou amb un rellotge de
-- segons reals en lloc del rellotge de mercat, i a asset_quotes la variació és respecte al preu de fa 24 hores (C3).
-- Els preus de les accions i els ETF no canvien: mateix rellotge i mateixa fórmula.
--
-- Tercera migració de la cadena SQL del Sprint 3 (després de 20261127120000_asset_prices.sql).
--
-- Després d'aquesta migració, 20261114120000_assets_catalog.sql ja no es pot tornar a executar sola: el seu check de
-- tipus només admet 'accio' i 'etf', i les criptomonedes no el compleixen. Aplicades en ordre, no hi ha cap problema.
--
-- La migració es pot tornar a executar.

-- --- Tipus 'cripto' i ISIN opcional ---
--
-- Les criptomonedes no tenen ISIN. El check de format i l'unique ja admeten null (null no és igual a cap altre
-- valor), així que només cal treure el not null.

alter table public.assets
    drop constraint if exists assets_type_valid,
    add constraint assets_type_valid check (type in ('accio', 'etf', 'cripto')),
    alter column isin drop not null;

-- --- Seed ---
--
-- - close_price_eur: preu d'ancoratge simulat. Tots per sobre de 10 €: el preu s'arrodoneix a 2 decimals, i un
--   preu de cèntims es mouria a salts de diversos punts percentuals.
-- - volatility i drift: més alts que els de les accions (C2). Amb el rellotge de 24 hores, entre 0,015 i 0,03 de
--   volatilitat i entre 0,08 i 0,15 de tendència donen un rang diari d'entre el 3 % i el 10 % (mesurat cada minut
--   durant 40 dies), quan les accions es mouen entre l'1 % i el 3 % per sessió.
-- - daily_change_pct i price_date ja no es fan servir (la variació es calcula), però encara són not null.

insert into public.assets
    (name, ticker, isin, type, close_price_eur, daily_change_pct, price_date, volatility, drift)
values
    ('Bitcoin', 'BTC', null, 'cripto', 85000.00, 0.00, '2026-12-01', 0.0150, 0.0800),
    ('Ethereum', 'ETH', null, 'cripto', 3000.00, 0.00, '2026-12-01', 0.0200, 0.1000),
    ('BNB', 'BNB', null, 'cripto', 600.00, 0.00, '2026-12-01', 0.0200, 0.1000),
    ('Litecoin', 'LTC', null, 'cripto', 90.00, 0.00, '2026-12-01', 0.0250, 0.1200),
    ('Solana', 'SOL', null, 'cripto', 150.00, 0.00, '2026-12-01', 0.0300, 0.1500)
on conflict (ticker) do update set
    name = excluded.name,
    isin = excluded.isin,
    type = excluded.type,
    close_price_eur = excluded.close_price_eur,
    daily_change_pct = excluded.daily_change_pct,
    price_date = excluded.price_date,
    volatility = excluded.volatility,
    drift = excluded.drift;

-- --- Horari ---
--
-- Mateixa funció que a 20261127120000_asset_prices.sql, amb 'cripto' sempre obert.

create or replace function public.market_is_open(p_asset_type text, p_at timestamptz default now())
returns boolean
language sql
stable
set search_path = ''
as $$
    select case
        when p_asset_type in ('accio', 'etf') then
            extract(isodow from (p_at at time zone 'Europe/Madrid')) between 1 and 5
            and (p_at at time zone 'Europe/Madrid')::time >= time '07:30'
            and (p_at at time zone 'Europe/Madrid')::time < time '23:00'
        when p_asset_type = 'cripto' then true
        else false
    end
$$;

-- Rellotge de les criptomonedes: segons reals des del mateix origen que el rellotge de mercat (dilluns 5 de gener
-- de 2026, 00:00, hora de Madrid), amb resolució d'1 segon. Avança a tota hora, també de nit i el cap de setmana.

create or replace function public.crypto_seconds(p_at timestamptz default now())
returns bigint
language sql
stable
set search_path = ''
as $$
    select floor(extract(epoch from p_at - (timestamp '2026-01-05 00:00' at time zone 'Europe/Madrid')))::bigint
$$;

revoke all on function public.market_is_open(text, timestamptz) from public, anon, authenticated;
grant execute on function public.market_is_open(text, timestamptz) to service_role;
revoke all on function public.crypto_seconds(timestamptz) from public, anon, authenticated;
grant execute on function public.crypto_seconds(timestamptz) to service_role;

-- --- Preu ---
--
-- Mateixa fórmula que a 20261127120000_asset_prices.sql (la documentació hi és). L'únic canvi és el rellotge m: per a
-- les criptomonedes, crypto_seconds; per a la resta, market_seconds com fins ara. Per això el preu de les accions i
-- dels ETF és exactament el mateix que abans, i el de les criptomonedes no s'atura mai.

create or replace function public.asset_price(p_asset_id bigint, p_at timestamptz default now())
returns numeric
language plpgsql
stable
set search_path = ''
as $$
declare
    v_type text;
    v_close double precision;
    v_volatility double precision;
    v_drift double precision;
    v_m double precision;
    v_noise double precision;
begin
    select type, close_price_eur, volatility, drift into v_type, v_close, v_volatility, v_drift
    from public.assets
    where id = p_asset_id;

    if not found then
        return null;
    end if;

    v_m := case when v_type = 'cripto' then public.crypto_seconds(p_at) else public.market_seconds(p_at) end;

    -- Soroll de cada segon, entre −0,05 % i +0,05 %: els 32 primers bits de l'md5 de (actiu, segon), entre −1 i 1
    v_noise := ('x' || substr(md5(p_asset_id::text || ':' || v_m::bigint::text), 1, 8))::bit(32)::integer / 2147483648.0;

    return round((v_close * exp(
        -- Tendència de setmanes: un cicle cada 30 sessions de 55.800 segons
        v_drift * sin(2 * pi() * v_m / (30 * 55800.0) + p_asset_id * 2.399)
        -- Dins del dia: cicles de 45 minuts, 2 hores i 5 hores
        + v_volatility * (
            0.55 * sin(2 * pi() * v_m / 2700.0 + p_asset_id * 1.731)
            + 0.30 * sin(2 * pi() * v_m / 7200.0 + p_asset_id * 0.947)
            + 0.15 * sin(2 * pi() * v_m / 18000.0 + p_asset_id * 3.083)
        )
        + 0.0005 * v_noise
    ))::numeric, 2);
end;
$$;

revoke all on function public.asset_price(bigint, timestamptz) from public, anon, authenticated;
grant execute on function public.asset_price(bigint, timestamptz) to service_role;

-- --- Cotització actual ---
--
-- Mateixes columnes, en el mateix ordre, que a 20261127120000_asset_prices.sql (create or replace view no deixa
-- canviar-les). Per a les criptomonedes:
-- - price_at: el segon actual, perquè el preu no s'atura mai.
-- - daily_change_pct: respecte al preu de fa 24 hores (C3), perquè no hi ha sessions.

create or replace view public.asset_quotes
with (security_invoker = true)
as
select
    a.id,
    a.name,
    a.ticker,
    a.isin,
    a.type,
    q.price,
    case
        when a.type = 'cripto' then date_trunc('second', now())
        else public.market_time(c.m)
    end as price_at,
    round((q.price / q.previous_close - 1) * 100, 2) as daily_change_pct,
    public.market_is_open(a.type) as market_open
from public.assets as a
cross join lateral (select public.market_seconds() as m) as c
cross join lateral (
    select
        public.asset_price(a.id) as price,
        case
            when a.type = 'cripto' then public.asset_price(a.id, now() - interval '24 hours')
            else public.asset_price(a.id, public.market_time(floor(c.m / 55800.0)::bigint * 55800 - 1))
        end as previous_close
) as q;

revoke all on public.asset_quotes from public, anon, authenticated;
grant select on public.asset_quotes to service_role;
