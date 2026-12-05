-- Tests de la cancel·lació d'una ordre pendent (US6.7, #210) contra un Postgres real amb les migracions aplicades:
-- la reserva i les unitats que s'alliberen, les ordres que ja no es poden cancel·lar, el token d'un altre usuari,
-- l'execució a l'obertura i l'historial. Tot va dins d'una transacció que es desfà al final. S'executa amb
-- supabase/tests/run.sh.

set client_min_messages = notice;

begin;

-- El backend crida les funcions amb la clau secreta (service_role)
set local request.jwt.claim.role = 'service_role';

create function pg_temp.ok(p_cond boolean, p_name text) returns void
language plpgsql as $$
begin
    if p_cond is not true then
        raise exception 'not ok - %', p_name;
    end if;
    raise notice 'ok - %', p_name;
end $$;

-- La sentència ha de fallar amb el codi d'error p_code
create function pg_temp.fails(p_sql text, p_code text, p_name text) returns void
language plpgsql as $$
begin
    begin
        execute p_sql;
    exception when others then
        if sqlstate = p_code then
            raise notice 'ok - %', p_name;
            return;
        end if;
        raise exception 'not ok - %: s''esperava %, s''ha obtingut % (%)', p_name, p_code, sqlstate, sqlerrm;
    end;
    raise exception 'not ok - %: no ha fallat', p_name;
end $$;

-- Saldo disponible i unitats lliures, com els calcula el backend (core/orders.pending_reservations)
create function pg_temp.available(p_user uuid) returns numeric
language sql as $$
    select a.balance - coalesce((select sum(reserved_amount) from public.orders where user_id = p_user and status = 'pendent'), 0)
    from public.accounts as a where a.user_id = p_user
$$;

create function pg_temp.free_units(p_user uuid, p_asset bigint) returns numeric
language sql as $$
    select coalesce((select units from public.positions where user_id = p_user and asset_id = p_asset), 0)
        - coalesce((select sum(units) from public.orders where user_id = p_user and asset_id = p_asset and side = 'venda' and status = 'pendent'), 0)
$$;

-- Instant en hora de Madrid
create function pg_temp.at(p_local text) returns timestamptz
language sql as $$ select (p_local::timestamp) at time zone 'Europe/Madrid' $$;

-- buy_asset i sell_asset fan servir now(). Dins d'aquesta transacció, el mercat de les accions i els ETF l'obre i el
-- tanca pg_temp.market, per crear ordres pendents; les cripto cotitzen sempre
create table pg_temp.market (open boolean not null);
insert into pg_temp.market values (true);

create or replace function public.market_is_open(p_asset_type text, p_at timestamptz default now())
returns boolean language sql stable as $$
    select case when p_asset_type = 'cripto' then true else (select open from pg_temp.market) end
$$;

do $$
declare
    v_user uuid := gen_random_uuid();
    v_other uuid := gen_random_uuid();
    v_aapl bigint := (select id from public.assets where ticker = 'AAPL');
    v_msft bigint := (select id from public.assets where ticker = 'MSFT');
    v_buy uuid;
    v_sell uuid;
    v_executed uuid;
    v_rejected uuid;
    v_due uuid;
    v_result jsonb;
    v_history record;
begin
    insert into auth.users (id) values (v_user), (v_other);
    update public.accounts set balance = 10000 where user_id in (v_user, v_other);

    -- Una compra executada (2 MSFT) amb el mercat obert, i ordres pendents amb el mercat tancat
    v_executed := (public.buy_asset(v_user, v_msft, 2) ->> 'order_id')::uuid;
    update pg_temp.market set open = false;
    v_buy := (public.buy_asset(v_user, v_aapl, 5) ->> 'order_id')::uuid;
    v_sell := (public.sell_asset(v_user, v_msft, 2) ->> 'order_id')::uuid;
    v_rejected := (public.buy_asset(v_user, v_aapl, 1) ->> 'order_id')::uuid;
    update public.orders set status = 'rebutjada', rejection_reason = 'Saldo insuficient en el moment de l''execució.' where id = v_rejected;

    -- --- Compra pendent (C2) ---
    perform pg_temp.ok(pg_temp.available(v_user) < (select balance from public.accounts where user_id = v_user), 'abans: la compra pendent reserva part del saldo');
    v_result := public.cancel_order(v_user, v_buy);
    perform pg_temp.ok(v_result = jsonb_build_object('order_id', v_buy, 'status', 'cancellada'), 'cancel·lació: torna l''ordre i l''estat cancellada');
    perform pg_temp.ok((select status from public.orders where id = v_buy) = 'cancellada', 'compra pendent: queda cancel·lada');
    perform pg_temp.ok(pg_temp.available(v_user) = (select balance from public.accounts where user_id = v_user), 'compra cancel·lada: la reserva s''allibera i tot el saldo és disponible');
    perform pg_temp.ok(
        (select estimated_total is not null and reserved_amount is not null and executed_at is null and cash_movement_id is null from public.orders where id = v_buy),
        'compra cancel·lada: conserva els estimats, sense execució ni moviment'
    );

    -- --- Venda pendent ---
    perform pg_temp.ok(pg_temp.free_units(v_user, v_msft) = 0, 'abans: la venda pendent reserva les 2 unitats');
    perform public.cancel_order(v_user, v_sell);
    perform pg_temp.ok(pg_temp.free_units(v_user, v_msft) = 2, 'venda cancel·lada: les unitats tornen a ser lliures');
    perform pg_temp.ok((select units from public.positions where user_id = v_user and asset_id = v_msft) = 2, 'venda cancel·lada: la posició no canvia');

    -- --- Ordres que no es poden cancel·lar (C3) ---
    perform pg_temp.fails(format('select public.cancel_order(%L, %L)', v_user, v_buy), 'P0008', 'una ordre ja cancel·lada: P0008');
    perform pg_temp.fails(format('select public.cancel_order(%L, %L)', v_user, v_executed), 'P0008', 'una ordre executada: P0008');
    perform pg_temp.fails(format('select public.cancel_order(%L, %L)', v_user, v_rejected), 'P0008', 'una ordre rebutjada: P0008');
    perform pg_temp.fails(format('select public.cancel_order(%L, %L)', v_other, v_executed), 'P0007', 'l''ordre d''un altre usuari: P0007, com si no existís');
    perform pg_temp.fails(format('select public.cancel_order(%L, %L)', v_user, gen_random_uuid()), 'P0007', 'una ordre que no existeix: P0007');

    -- --- Execució a l'obertura ---
    -- Una ordre cancel·lada ja no s'executa encara que hagi passat l'obertura
    v_due := (public.buy_asset(v_user, v_aapl, 1) ->> 'order_id')::uuid;
    update public.orders set created_at = pg_temp.at('2026-11-27 23:30:00') where id in (v_due, v_buy);
    perform public.cancel_order(v_user, v_due);
    perform public.execute_due_orders(v_user);
    perform pg_temp.ok(
        (select bool_and(status = 'cancellada') from public.orders where id in (v_due, v_buy)),
        'execució a l''obertura: les ordres cancel·lades no s''executen'
    );

    -- --- Historial ---
    select * into v_history from public.account_history where id = v_buy;
    perform pg_temp.ok(
        v_history.status = 'cancellada' and not v_history.is_pending and v_history.balance_after is null and v_history.amount < 0,
        'historial: la compra cancel·lada surt amb el seu estat, l''import estimat i sense saldo'
    );

    -- --- Check ---
    perform pg_temp.fails(
        format('update public.orders set status = ''cancellada'' where id = %L', v_executed), '23514',
        'check: una ordre executada no es pot marcar cancel·lada'
    );

    -- --- Token d'un altre usuari ---
    v_buy := (public.buy_asset(v_user, v_aapl, 1) ->> 'order_id')::uuid;
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    perform set_config('request.jwt.claim.sub', v_other::text, true);
    perform pg_temp.fails(format('select public.cancel_order(%L, %L)', v_user, v_buy), '42501', 'amb el token d''un altre usuari: 42501');
    perform set_config('request.jwt.claim.role', 'service_role', true);
end $$;

-- --- Permisos ---

do $$
begin
    perform pg_temp.ok(not has_function_privilege('authenticated', 'public.cancel_order(uuid, uuid)', 'execute'), 'permisos: authenticated no pot executar cancel_order');
    perform pg_temp.ok(has_function_privilege('service_role', 'public.cancel_order(uuid, uuid)', 'execute'), 'permisos: service_role pot executar cancel_order');
end $$;

rollback;
