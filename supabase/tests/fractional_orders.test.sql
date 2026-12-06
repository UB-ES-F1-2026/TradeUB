-- Tests de les fraccions i les ordres per import (US14.1, #217) contra un Postgres real amb les migracions aplicades:
-- unitats amb 8 decimals, compra i venda per import, mínim d'1 €, "Ven-ho tot", idempotència per import, ordres
-- pendents per import i execució a l'obertura. Tot va dins d'una transacció que es desfà al final. S'executa amb
-- supabase/tests/run.sh.

set client_min_messages = notice;

begin;

-- El backend crida les funcions amb la clau secreta (service_role)
set local request.jwt.claim.role = 'service_role';

-- Els preus els fixa pg_temp.prices, perquè els imports siguin exactes i es puguin canviar entre la creació d'una ordre
-- i l'execució a l'obertura. now() no es pot moure: el mercat de les accions i els ETF l'obre i el tanca
-- pg_temp.market, a qualsevol hora (també de nit i el cap de setmana); les cripto cotitzen sempre
create table pg_temp.prices (asset_id bigint primary key, price numeric not null);
create table pg_temp.market (open boolean not null);
insert into pg_temp.market values (true);

create or replace function public.asset_price(p_asset_id bigint, p_at timestamptz default now())
returns numeric language sql stable as $$ select price from pg_temp.prices where asset_id = p_asset_id $$;

create or replace function public.market_is_open(p_asset_type text, p_at timestamptz default now())
returns boolean language sql stable as $$
    select case when p_asset_type = 'cripto' then true else (select open from pg_temp.market) end
$$;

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

create function pg_temp.is_text(p_got text, p_want text, p_name text) returns void
language plpgsql as $$
begin
    if p_got is distinct from p_want then
        raise exception 'not ok - %: s''esperava "%", s''ha obtingut "%"', p_name, p_want, p_got;
    end if;
    raise notice 'ok - %', p_name;
end $$;

create function pg_temp.throws(p_sql text, p_code text, p_name text) returns void
language plpgsql as $$
begin
    begin
        execute p_sql;
    -- P0004 (actiu no trobat) és també el codi d'assert_failure, que others no captura
    exception when others or assert_failure then
        if sqlstate = p_code then
            raise notice 'ok - %', p_name;
            return;
        end if;
        raise exception 'not ok - %: s''esperava l''error %, s''ha obtingut % (%)', p_name, p_code, sqlstate, sqlerrm;
    end;
    raise exception 'not ok - %: s''esperava l''error %, no n''hi ha hagut cap', p_name, p_code;
end $$;

-- Usuari nou amb el saldo indicat. El trigger de auth.users ja li crea el compte
create function pg_temp.new_user(p_balance numeric) returns uuid
language plpgsql as $$
declare
    v_user uuid := gen_random_uuid();
begin
    insert into auth.users (id) values (v_user);
    update public.accounts set balance = p_balance where user_id = v_user;
    return v_user;
end $$;

create function pg_temp.asset(p_ticker text) returns bigint
language sql as $$ select id from public.assets where ticker = p_ticker $$;

create function pg_temp.balance(p_user uuid) returns numeric
language sql as $$ select balance from public.accounts where user_id = p_user $$;

create function pg_temp.held(p_user uuid, p_asset bigint) returns numeric
language sql as $$ select units from public.positions where user_id = p_user and asset_id = p_asset $$;

create function pg_temp.at(p_local text) returns timestamptz
language sql as $$ select (p_local::timestamp) at time zone 'Europe/Madrid' $$;

-- Actius de prova: una cripto a 90.000 € (les unitats per import tenen 8 decimals) i una acció a 10 €, que pot quedar
-- pendent
insert into public.assets (name, ticker, isin, type, close_price_eur, daily_change_pct, price_date) values
    ('Fracció cripto', 'FRC', null, 'cripto', 90000.00, 0, '2026-12-01'),
    ('Fracció acció', 'FRA', 'XX0000001410', 'accio', 10.00, 0, '2026-12-01');
insert into pg_temp.prices values (pg_temp.asset('FRC'), 90000.00), (pg_temp.asset('FRA'), 10.00);

-- --- Validació (C2, C3) ---

do $$
declare
    v_user uuid := pg_temp.new_user(1000);
    v_frc bigint := pg_temp.asset('FRC');
begin
    perform pg_temp.throws(format('select public.buy_asset(%L, %s, 1, null, 50)', v_user, v_frc), '22023', 'compra amb unitats i import alhora: 22023');
    perform pg_temp.throws(format('select public.buy_asset(%L, %s, null, null, null)', v_user, v_frc), '22023', 'compra sense unitats ni import: 22023');
    perform pg_temp.throws(format('select public.buy_asset(%L, %s, null, null, 0)', v_user, v_frc), '22023', 'compra d''un import de 0: 22023');
    perform pg_temp.throws(format('select public.buy_asset(%L, %s, null, null, -5)', v_user, v_frc), '22023', 'compra d''un import negatiu: 22023');
    perform pg_temp.throws(format('select public.buy_asset(%L, %s, null, null, 10.001)', v_user, v_frc), '22023', 'compra d''un import amb 3 decimals: 22023');
    perform pg_temp.throws(format('select public.sell_asset(%L, %s, 1, null, 50)', v_user, v_frc), '22023', 'venda amb unitats i import alhora: 22023');
    perform pg_temp.throws(format('select public.sell_asset(%L, %s, null, null, 10.001)', v_user, v_frc), '22023', 'venda d''un import amb 3 decimals: 22023');
    perform pg_temp.is(pg_temp.balance(v_user), 1000, 'validació: el saldo no canvia');
end $$;

-- --- Unitats amb decimals (C2) ---

do $$
declare
    v_user uuid := pg_temp.new_user(1000);
    v_fra bigint := pg_temp.asset('FRA');
    v_result jsonb;
begin
    v_result := public.buy_asset(v_user, v_fra, 3);
    perform pg_temp.is_text(v_result ->> 'units', '3', 'unitats: la posició entera es retorna sense decimals');
    perform pg_temp.is_text(v_result ->> 'order_units', '3', 'unitats: les de l''ordre, també');

    -- 0,12345678 × 10 € = 1,2345678 €, arrodonit a 1,23 €; comissió ceil(1,23) / 100 = 0,02 €
    v_result := public.buy_asset(v_user, v_fra, 0.12345678);
    perform pg_temp.is_text(v_result ->> 'order_units', '0.12345678', 'unitats: es compren 8 decimals');
    perform pg_temp.is_text(v_result ->> 'units', '3.12345678', 'unitats: la posició suma les fraccions');
    perform pg_temp.is((v_result ->> 'cost')::numeric, 1.23, 'unitats: el cost és round(unitats × preu, 2)');
    perform pg_temp.is((v_result ->> 'commission')::numeric, 0.02, 'unitats: la comissió es calcula com sempre');
    perform pg_temp.is(pg_temp.held(v_user, v_fra), 3.12345678, 'unitats: la posició desa les fraccions');
    perform pg_temp.ok(
        (select requested_amount is null from public.orders where user_id = v_user and units = 0.12345678),
        'unitats: una ordre per unitats no té import demanat'
    );
end $$;

-- --- Compra per import (C3) ---

do $$
declare
    v_user uuid := pg_temp.new_user(1000);
    v_frc bigint := pg_temp.asset('FRC');
    v_result jsonb;
    v_order record;
begin
    -- 50 € / 90.000 € = 0,000555555…, truncat a 0,00055555; el cost és 49,9995 €, arrodonit a 50,00 €
    v_result := public.buy_asset(v_user, v_frc, null, null, 50);
    perform pg_temp.is_text(v_result ->> 'order_units', '0.00055555', 'import: les unitats són trunc(import / preu, 8)');
    perform pg_temp.is((v_result ->> 'cost')::numeric, 50.00, 'import: el cost és l''import invertit');
    perform pg_temp.is((v_result ->> 'commission')::numeric, 0.50, 'import: la comissió es suma a l''import');
    perform pg_temp.is((v_result ->> 'total')::numeric, 50.50, 'import: el total és l''import més la comissió');
    perform pg_temp.is(pg_temp.balance(v_user), 949.50, 'import: el saldo baixa el total');
    perform pg_temp.is(pg_temp.held(v_user, v_frc), 0.00055555, 'import: la posició té les unitats calculades');
    perform pg_temp.is((v_result ->> 'avg_price')::numeric, round(50.50 / 0.00055555, 6), 'import: el preu mitjà inclou la comissió');

    select units, requested_amount, amount into v_order from public.orders where id = (v_result ->> 'order_id')::uuid;
    perform pg_temp.is(v_order.units, 0.00055555, 'import: l''ordre desa les unitats');
    perform pg_temp.is(v_order.requested_amount, 50, 'import: l''ordre desa l''import demanat');

    -- Mínim d'1 € als dos modes (decisió del PO, 1/12). 1 € / 90.000 € = 0,00001111 unitats, 0,9999 € → 1,00 €
    v_result := public.buy_asset(v_user, v_frc, null, null, 1);
    perform pg_temp.is((v_result ->> 'cost')::numeric, 1.00, 'mínim: una compra d''1 € s''accepta');
    perform pg_temp.throws(format('select public.buy_asset(%L, %s, null, null, 0.99)', v_user, v_frc), 'P0009', 'mínim: una compra de 0,99 € dona P0009');
    perform pg_temp.throws(format('select public.buy_asset(%L, %s, 0.00001)', v_user, v_frc), 'P0009', 'mínim: una compra per unitats de 0,90 € dona P0009');
end $$;

-- --- Venda per import i "Ven-ho tot" (C3, C5) ---

do $$
declare
    v_user uuid := pg_temp.new_user(1000);
    v_dust uuid := pg_temp.new_user(1000);
    v_frc bigint := pg_temp.asset('FRC');
    v_result jsonb;
begin
    perform public.buy_asset(v_user, v_frc, null, null, 50);

    -- 9 € / 90.000 € = 0,0001 unitats; la comissió es descompta (decisió del PO)
    v_result := public.sell_asset(v_user, v_frc, null, null, 9);
    perform pg_temp.is_text(v_result ->> 'order_units', '0.0001', 'venda per import: les unitats són trunc(import / preu, 8)');
    perform pg_temp.is((v_result ->> 'amount')::numeric, 9.00, 'venda per import: l''import brut');
    perform pg_temp.is((v_result ->> 'net')::numeric, 8.91, 'venda per import: el net descompta la comissió');
    perform pg_temp.is_text(v_result ->> 'units', '0.00045555', 'venda per import: les unitats lliures que queden');

    perform pg_temp.throws(format('select public.sell_asset(%L, %s, 0.00001)', v_user, v_frc), 'P0009', 'mínim: una venda parcial de 0,90 € dona P0009');

    -- Deixa 0,00001 unitats (0,90 €) i les ven totes: "Ven-ho tot" no té mínim
    perform public.sell_asset(v_user, v_frc, 0.00044555);
    v_result := public.sell_asset(v_user, v_frc, 0.00001);
    perform pg_temp.is((v_result ->> 'net')::numeric, 0.89, 'ven-ho tot: menys d''1 € s''accepta si són totes les unitats lliures');
    perform pg_temp.is_text(v_result ->> 'units', '0', 'ven-ho tot: no queda cap unitat');
    perform pg_temp.ok(pg_temp.held(v_user, v_frc) is null, 'ven-ho tot: la posició s''esborra');

    -- Una posició de 0,0009 € no cobreix la comissió: el net seria 0 i cash_movements no l'admet
    insert into public.positions (user_id, asset_id, units, avg_price) values (v_dust, v_frc, 0.00000001, 90000);
    perform pg_temp.throws(format('select public.sell_asset(%L, %s, 0.00000001)', v_dust, v_frc), 'P0009', 'residu: vendre menys de 0,02 € dona P0009');
    perform pg_temp.throws(format('select public.sell_asset(%L, %s, null, null, 50)', v_dust, v_frc), 'P0005', 'venda per import: més unitats de les lliures dona P0005');
    perform pg_temp.is(pg_temp.balance(v_dust), 1000, 'residu: el saldo no canvia');

    -- Amb el mercat tancat tampoc queda pendent: a l'obertura no es podria executar
    insert into public.positions (user_id, asset_id, units, avg_price) values (v_dust, pg_temp.asset('FRA'), 0.0001, 10);
    update pg_temp.market set open = false;
    perform pg_temp.throws(format('select public.sell_asset(%L, %s, 0.0001)', v_dust, pg_temp.asset('FRA')), 'P0009', 'residu: amb el mercat tancat, P0009 i cap ordre pendent');
    update pg_temp.market set open = true;
end $$;

-- "Ven-ho tot" compta les unitats lliures, no les de la posició: amb una venda pendent, vendre les que queden lliures
-- tampoc té mínim

do $$
declare
    v_user uuid := pg_temp.new_user(1000);
    v_fra bigint := pg_temp.asset('FRA');
    v_result jsonb;
begin
    perform public.buy_asset(v_user, v_fra, 0.15);
    update pg_temp.market set open = false;

    perform public.sell_asset(v_user, v_fra, 0.1);
    perform pg_temp.throws(format('select public.sell_asset(%L, %s, 0.04)', v_user, v_fra), 'P0009', 'lliures: vendre 0,40 € de 0,50 € lliures dona P0009');
    v_result := public.sell_asset(v_user, v_fra, 0.05);
    perform pg_temp.is_text(v_result ->> 'status', 'pendent', 'lliures: vendre les 0,05 unitats lliures (0,50 €) s''accepta');
    perform pg_temp.is_text(v_result ->> 'units', '0', 'lliures: no en queda cap de lliure');

    update pg_temp.market set open = true;
end $$;

-- --- Idempotència per import ---
--
-- En repetir una ordre per import, les unitats es tornarien a calcular amb el preu nou: es compara l'import demanat

do $$
declare
    v_user uuid := pg_temp.new_user(1000);
    v_frc bigint := pg_temp.asset('FRC');
    v_key uuid := gen_random_uuid();
    v_sell_key uuid := gen_random_uuid();
    v_first jsonb;
    v_again jsonb;
begin
    v_first := public.buy_asset(v_user, v_frc, null, v_key, 50);
    update pg_temp.prices set price = 100000.00 where asset_id = v_frc;

    v_again := public.buy_asset(v_user, v_frc, null, v_key, 50);
    perform pg_temp.ok((v_again ->> 'replayed')::boolean, 'idempotència: la mateixa clau i el mateix import és una repetició');
    perform pg_temp.ok(v_again ->> 'order_id' = v_first ->> 'order_id', 'idempotència: torna la mateixa ordre encara que el preu hagi canviat');
    perform pg_temp.is_text(v_again ->> 'order_units', '0.00055555', 'idempotència: amb les unitats de l''ordre desada');
    perform pg_temp.is(pg_temp.balance(v_user), 949.50, 'idempotència: només es cobra una vegada');
    perform pg_temp.throws(format('select public.buy_asset(%L, %s, null, %L, 60)', v_user, v_frc, v_key), 'P0006', 'idempotència: la mateixa clau amb un altre import dona P0006');
    perform pg_temp.throws(format('select public.buy_asset(%L, %s, 0.00055555, %L)', v_user, v_frc, v_key), 'P0006', 'idempotència: la mateixa clau per unitats dona P0006');

    -- 9 € / 100.000 € = 0,00009 unitats
    perform public.sell_asset(v_user, v_frc, null, v_sell_key, 9);
    v_again := public.sell_asset(v_user, v_frc, null, v_sell_key, 9);
    perform pg_temp.ok((v_again ->> 'replayed')::boolean, 'idempotència: també a la venda per import');
    perform pg_temp.throws(format('select public.sell_asset(%L, %s, 0.00009, %L)', v_user, v_frc, v_sell_key), 'P0006', 'idempotència: la venda per unitats amb la mateixa clau dona P0006');

    update pg_temp.prices set price = 90000.00 where asset_id = v_frc;
end $$;

-- --- Ordres pendents per import i execució a l'obertura (C6) ---

do $$
declare
    v_user uuid := pg_temp.new_user(1000);
    v_fra bigint := pg_temp.asset('FRA');
    v_result jsonb;
    v_order record;
begin
    update pg_temp.market set open = false;

    -- Amb el preu aturat de 10 €, 50 € són 5 unitats, que queden fixades a l'ordre
    v_result := public.buy_asset(v_user, v_fra, null, null, 50);
    perform pg_temp.is_text(v_result ->> 'status', 'pendent', 'pendent per import: amb el mercat tancat queda pendent');
    perform pg_temp.is_text(v_result ->> 'order_units', '5', 'pendent per import: les unitats es fixen amb el preu aturat');

    select units, requested_amount, reserved_amount into v_order from public.orders where id = (v_result ->> 'order_id')::uuid;
    perform pg_temp.is(v_order.units, 5, 'pendent per import: l''ordre desa les unitats');
    perform pg_temp.is(v_order.requested_amount, 50, 'pendent per import: i l''import demanat');
    perform pg_temp.is(v_order.reserved_amount, 50.50, 'pendent per import: reserva l''import més la comissió');

    -- A l'obertura el preu és 12 €: s'executen les 5 unitats, no 50 € al preu nou
    update public.orders set created_at = pg_temp.at('2026-11-27 23:30:00') where id = (v_result ->> 'order_id')::uuid;
    update pg_temp.prices set price = 12.00 where asset_id = v_fra;
    perform pg_temp.is(public.execute_due_orders(v_user), 1, 'obertura: executa l''ordre per import');

    select status, units, amount, commission, total into v_order from public.orders where id = (v_result ->> 'order_id')::uuid;
    perform pg_temp.is_text(v_order.status, 'executada', 'obertura: l''ordre per import queda executada');
    perform pg_temp.is(v_order.units, 5, 'obertura: amb les unitats fixades');
    perform pg_temp.is(v_order.amount, 60.00, 'obertura: l''import és el de les unitats al preu d''obertura');
    perform pg_temp.is(v_order.total, 60.60, 'obertura: més la comissió');
    perform pg_temp.is(pg_temp.balance(v_user), 939.40, 'obertura: el saldo baixa el total real');

    update pg_temp.prices set price = 10.00 where asset_id = v_fra;
    update pg_temp.market set open = true;
end $$;

-- Una venda pendent que a l'obertura ja no cobreix la comissió queda rebutjada, i no atura la resta d'ordres

do $$
declare
    v_user uuid := pg_temp.new_user(1000);
    v_fra bigint := pg_temp.asset('FRA');
    v_sell uuid;
    v_buy uuid;
    v_order record;
begin
    insert into public.positions (user_id, asset_id, units, avg_price) values (v_user, v_fra, 0.002, 10);
    update pg_temp.market set open = false;

    -- 0,002 × 10 € = 0,02 €, comissió 0,01 €, net 0,01 €: són totes les unitats lliures i s'accepta
    v_sell := (public.sell_asset(v_user, v_fra, 0.002) ->> 'order_id')::uuid;
    v_buy := (public.buy_asset(v_user, v_fra, 1) ->> 'order_id')::uuid;
    update public.orders set created_at = pg_temp.at('2026-11-27 23:30:00') where id in (v_sell, v_buy);

    -- A 5 €, 0,01 € de venda menys 0,01 € de comissió és un net de 0
    update pg_temp.prices set price = 5.00 where asset_id = v_fra;
    perform pg_temp.is(public.execute_due_orders(v_user), 2, 'obertura: processa les dues ordres');

    select status, rejection_reason, cash_movement_id into v_order from public.orders where id = v_sell;
    perform pg_temp.is_text(v_order.status, 'rebutjada', 'obertura: la venda que no cobreix la comissió queda rebutjada');
    perform pg_temp.is_text(v_order.rejection_reason, 'L''import de la venda no cobria la comissió en el moment de l''execució.', 'obertura: amb el motiu');
    perform pg_temp.ok(v_order.cash_movement_id is null, 'obertura: sense moviment');
    perform pg_temp.is_text((select status from public.orders where id = v_buy), 'executada', 'obertura: la compra del mateix usuari s''executa igualment');
    perform pg_temp.is(pg_temp.held(v_user, v_fra), 1.002, 'obertura: la posició conserva les unitats de la venda rebutjada');

    update pg_temp.prices set price = 10.00 where asset_id = v_fra;
    update pg_temp.market set open = true;
end $$;

-- --- Posicions ---

do $$
begin
    perform pg_temp.ok(
        not exists (select 1 from pg_constraint where conname = 'positions_units_whole'),
        'posicions: ja no hi ha la restricció d''unitats enteres'
    );
end $$;

rollback;
