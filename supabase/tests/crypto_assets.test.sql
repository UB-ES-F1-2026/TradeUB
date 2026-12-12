-- Tests de les criptomonedes al catàleg (US5.7, #200) contra un Postgres real amb les migracions aplicades: catàleg,
-- horari de 24 hores, rellotge de segons reals, preu (també el determinisme i el rang de la fórmula de US5.8, #295),
-- cotització, compra i venda. Tot va dins d'una transacció que es desfà al final. S'executa amb supabase/tests/run.sh.
--
-- Els instants van en hora de Madrid. La setmana de referència és la del 30/11/2026 (dilluns) al 6/12/2026 (diumenge).

set client_min_messages = notice;

begin;

-- El backend calcula els preus amb la clau secreta (service_role)
set local request.jwt.claim.role = 'service_role';

create function pg_temp.ok(p_cond boolean, p_name text) returns void
language plpgsql as $$
begin
    if p_cond is not true then
        raise exception 'not ok - %', p_name;
    end if;
    raise notice 'ok - %', p_name;
end $$;

create function pg_temp.is(p_got numeric, p_want numeric, p_name text) returns void
language plpgsql as $$
begin
    if p_got is distinct from p_want then
        raise exception 'not ok - %: s''esperava %, s''ha obtingut %', p_name, p_want, p_got;
    end if;
    raise notice 'ok - %', p_name;
end $$;

-- Instant en hora de Madrid
create function pg_temp.at(p_local text) returns timestamptz
language sql as $$ select (p_local::timestamp) at time zone 'Europe/Madrid' $$;

-- --- Catàleg (C1) ---

do $$
begin
    perform pg_temp.ok(
        (select array_agg(ticker order by ticker) from public.assets where type = 'cripto') = array['BNB', 'BTC', 'ETH', 'LTC', 'SOL'],
        'catàleg: hi ha BTC, ETH, SOL, BNB i LTC amb el tipus cripto'
    );
    perform pg_temp.ok(
        (select bool_and(isin is null) from public.assets where type = 'cripto'),
        'catàleg: les criptomonedes no tenen ISIN'
    );
end $$;

-- --- Horari (C2) ---

do $$
begin
    perform pg_temp.ok(public.market_is_open('cripto', pg_temp.at('2026-12-05 12:00:00')), 'horari: dissabte la cripto és oberta');
    perform pg_temp.ok(public.market_is_open('cripto', pg_temp.at('2026-12-06 03:00:00')), 'horari: diumenge de matinada la cripto és oberta');
    perform pg_temp.ok(public.market_is_open('cripto', pg_temp.at('2026-12-01 03:00:00')), 'horari: un dia feiner de matinada la cripto és oberta');
    perform pg_temp.ok(not public.market_is_open('accio', pg_temp.at('2026-12-05 12:00:00')), 'horari: dissabte les accions continuen tancades');
end $$;

-- --- Rellotge de segons reals ---

do $$
begin
    perform pg_temp.is(
        public.crypto_seconds(pg_temp.at('2026-12-07 07:30:00')) - public.crypto_seconds(pg_temp.at('2026-12-04 22:59:59')),
        extract(epoch from pg_temp.at('2026-12-07 07:30:00') - pg_temp.at('2026-12-04 22:59:59')),
        'rellotge: el cap de setmana compta tots els segons'
    );
    perform pg_temp.is(
        public.crypto_seconds(pg_temp.at('2026-03-29 03:00:00')) - public.crypto_seconds(pg_temp.at('2026-03-29 01:59:59')), 1,
        'rellotge: el canvi d''hora no hi afegeix cap hora'
    );
    perform pg_temp.is(
        public.crypto_seconds(pg_temp.at('2026-12-05 12:00:00.999')), public.crypto_seconds(pg_temp.at('2026-12-05 12:00:00')),
        'rellotge: resolució d''1 segon'
    );
end $$;

-- --- Preu (C2) ---

do $$
declare
    v_moving integer;
begin
    -- Tres moments del dissabte, cadascun amb un preu diferent
    select count(*) into v_moving
    from public.assets as a
    where a.type = 'cripto'
        and public.asset_price(a.id, pg_temp.at('2026-12-05 03:00:00')) <> public.asset_price(a.id, pg_temp.at('2026-12-05 12:00:00'))
        and public.asset_price(a.id, pg_temp.at('2026-12-05 12:00:00')) <> public.asset_price(a.id, pg_temp.at('2026-12-05 21:00:00'))
        and public.asset_price(a.id, pg_temp.at('2026-12-05 03:00:00')) <> public.asset_price(a.id, pg_temp.at('2026-12-05 21:00:00'));
    perform pg_temp.is(v_moving, 5, 'preu: el dissabte el preu de cada criptomoneda canvia');
end $$;

-- Cap salt de més del 0,5 % entre dos segons seguits, també a l'hora del tancament de la borsa (23:00)
do $$
declare
    v_jump numeric;
begin
    with prices as (
        select a.id, s.at, public.asset_price(a.id, s.at) as price
        from public.assets as a,
            generate_series(pg_temp.at('2026-12-04 22:30:00'), pg_temp.at('2026-12-04 23:30:00'), interval '1 second') as s(at)
        where a.type = 'cripto'
    )
    select max(abs(price / lag_price - 1)) into v_jump
    from (select price, lag(price) over (partition by id order by at) as lag_price from prices) as p;

    perform pg_temp.ok(v_jump <= 0.005, format('preu: cap salt de més del 0,5 %% entre dos segons seguits (màxim %s %%)', round(v_jump * 100, 3)));
end $$;

-- Rang de 24 hores entre el 3 % i el 10 %, amb una mostra cada minut, de cada criptomoneda durant 7 dies: es mouen
-- més que les accions, que no passen del 3 % (asset_prices.test.sql)
do $$
declare
    v_min numeric;
    v_max numeric;
begin
    with samples as (
        select a.id, d.day, public.asset_price(a.id, s.at) as price
        from public.assets as a,
            generate_series(0, 6) as d(day),
            generate_series(
                pg_temp.at('2026-11-30 00:00:00') + d.day * interval '1 day',
                pg_temp.at('2026-11-30 23:59:00') + d.day * interval '1 day',
                interval '1 minute'
            ) as s(at)
        where a.type = 'cripto'
    ), ranges as (
        select max(price) / min(price) - 1 as r from samples group by id, day
    )
    select min(r), max(r) into v_min, v_max from ranges;

    perform pg_temp.ok(v_min >= 0.03, format('preu: el rang de 24 hores és almenys del 3 %% (mínim %s %%)', round(v_min * 100, 2)));
    perform pg_temp.ok(v_max <= 0.10, format('preu: el rang de 24 hores no passa del 10 %% (màxim %s %%)', round(v_max * 100, 2)));
end $$;

-- --- Determinisme i preu de referència (US5.8) ---
--
-- US5.8 (#295) va canviar la fórmula de tots els actius: els preus de referència de les accions i els ETF són a
-- asset_prices.test.sql. El de BTC està calculat amb 20261212120000_asset_price_noise.sql: si canvia, s'ha tocat la
-- fórmula, el rellotge de segons reals o els paràmetres de BTC.

do $$
declare
    v_btc bigint := (select id from public.assets where ticker = 'BTC');
begin
    perform pg_temp.is(
        public.asset_price(v_btc, pg_temp.at('2026-12-05 12:00:00')), public.asset_price(v_btc, pg_temp.at('2026-12-05 12:00:00')),
        'preu: el mateix instant dona el mateix preu (determinista)'
    );
    perform pg_temp.is(public.asset_price(v_btc, pg_temp.at('2026-12-05 12:00:00')), 81162.91, 'preu: el de BTC el dissabte és el de referència');
end $$;

-- --- Cotització actual (C3) ---

do $$
declare
    v_quote record;
begin
    select * into v_quote from public.asset_quotes where ticker = 'BTC';

    perform pg_temp.is(v_quote.price, public.asset_price(v_quote.id), 'cotització: el preu de BTC és el del motor ara');
    perform pg_temp.ok(v_quote.price_at = date_trunc('second', now()), 'cotització: price_at de BTC és el segon actual');
    perform pg_temp.ok(v_quote.market_open, 'cotització: BTC sempre cotitza');
    perform pg_temp.is(
        v_quote.daily_change_pct,
        round((v_quote.price / public.asset_price(v_quote.id, now() - interval '24 hours') - 1) * 100, 2),
        'cotització: la variació de BTC és respecte al preu de fa 24 hores'
    );
end $$;

-- --- Compra i venda (C4) ---
--
-- buy_asset i sell_asset fan servir l'instant de la transacció (now()), que no es pot moure al cap de setmana. Que les
-- cripto s'executin sempre a l'instant ho garanteix market_is_open, que és cert a qualsevol hora (vegeu l'horari): és
-- el que farà servir US6.6 per deixar les ordres pendents.

do $$
declare
    v_user uuid := gen_random_uuid();
    v_btc bigint := (select id from public.assets where ticker = 'BTC');
    v_price numeric := public.asset_price(v_btc);
    v_buy jsonb;
    v_sell jsonb;
begin
    insert into auth.users (id) values (v_user);
    update public.accounts set balance = 200000 where user_id = v_user;

    v_buy := public.buy_asset(v_user, v_btc, 1);
    v_sell := public.sell_asset(v_user, v_btc, 1);

    perform pg_temp.is((v_buy ->> 'price')::numeric, v_price, 'compra: BTC al preu del motor');
    perform pg_temp.is((v_buy ->> 'commission')::numeric, 1.00, 'compra: BTC amb la mateixa comissió (màxim 1 €)');
    perform pg_temp.is((v_sell ->> 'price')::numeric, v_price, 'venda: BTC al preu del motor');
    perform pg_temp.is((v_sell ->> 'units')::numeric, 0, 'venda: no queda cap BTC');
    perform pg_temp.ok(
        (select bool_and(status = 'executada') and count(*) = 2 from public.orders where user_id = v_user),
        'ordres: la compra i la venda de BTC s''executen a l''instant'
    );
end $$;

-- --- Permisos ---

do $$
begin
    perform pg_temp.ok(
        not has_function_privilege('authenticated', 'public.crypto_seconds(timestamptz)', 'execute'),
        'permisos: authenticated no pot executar crypto_seconds'
    );
    perform pg_temp.ok(
        has_function_privilege('service_role', 'public.crypto_seconds(timestamptz)', 'execute'),
        'permisos: service_role pot executar crypto_seconds'
    );
end $$;

rollback;
