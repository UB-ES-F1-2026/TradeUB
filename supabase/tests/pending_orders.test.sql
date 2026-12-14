-- Tests de les ordres amb el mercat tancat (US6.6, #202) contra un Postgres real amb les migracions aplicades: ordres
-- pendents, reserva del saldo i de les unitats, saldo disponible, clau d'idempotència i historial. Els tests del
-- backend simulen les crides: aquí es comprova el que fan les funcions de veritat. Tot va dins d'una transacció que es
-- desfà al final. S'executa amb supabase/tests/run.sh.

set client_min_messages = notice;

begin;

-- El backend crida les funcions amb la clau secreta (service_role)
set local request.jwt.claim.role = 'service_role';

-- Esquema de proves: pg_temp no admet GRANT, i l'historial es llegeix com a usuari (authenticated)
create schema t;
grant usage on schema t to authenticated;

create function t.ok(p_cond boolean, p_name text) returns void
language plpgsql as $$
begin
    if p_cond is not true then
        raise exception 'not ok - %', p_name;
    end if;
    raise notice 'ok - %', p_name;
end $$;

create function t.is(p_got numeric, p_want numeric, p_name text) returns void
language plpgsql as $$
begin
    if p_got is distinct from p_want then
        raise exception 'not ok - %: s''esperava %, s''ha obtingut %', p_name, p_want, p_got;
    end if;
    raise notice 'ok - %', p_name;
end $$;

-- La sentència ha de fallar amb el codi d'error p_code
create function t.fails(p_sql text, p_code text, p_name text) returns void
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

grant execute on all functions in schema t to authenticated;

-- buy_asset i sell_asset fan servir now(), que no es pot moure. Dins d'aquesta transacció, el mercat de les accions i
-- els ETF l'obre i el tanca t.market; les cripto cotitzen sempre, com a 20261201120000_crypto_assets.sql
create table t.market (open boolean not null);
insert into t.market values (true);
grant select on t.market to authenticated;

create or replace function public.market_is_open(p_asset_type text, p_at timestamptz default now())
returns boolean language sql stable as $$
    select case when p_asset_type = 'cripto' then true else (select open from t.market) end
$$;

-- --- Checks de les ordres pendents ---
--
-- Amb la reserva a null, "reserved_amount > 0" dona null, i Postgres accepta un check que dona null: el check ha de
-- comprovar també "is not null"

do $$
declare
    v_user uuid := gen_random_uuid();
    v_aapl bigint := (select id from public.assets where ticker = 'AAPL');
    v_insert text;
begin
    insert into auth.users (id) values (v_user);
    v_insert := format(
        'insert into public.orders (user_id, asset_id, side, status, units, reserved_amount, estimated_price, estimated_total) '
        'values (%L, %s, ''compra'', ''pendent'', 1, %%s, 200, 201)', v_user, v_aapl
    );

    perform t.fails(format(v_insert, 'null'), '23514', 'check: una compra pendent sense reserva no es pot desar');
    perform t.fails(format(v_insert, '0'), '23514', 'check: una compra pendent amb reserva 0 no es pot desar');
end $$;

-- --- Compra pendent i saldo disponible (C1, C3) ---

do $$
declare
    v_user uuid := gen_random_uuid();
    v_aapl bigint := (select id from public.assets where ticker = 'AAPL');
    v_btc bigint := (select id from public.assets where ticker = 'BTC');
    v_price numeric := public.asset_price(v_aapl);
    v_buy jsonb;
    v_total numeric;
begin
    insert into auth.users (id) values (v_user);
    update public.accounts set balance = 10000 where user_id = v_user;
    update t.market set open = false;

    v_buy := public.buy_asset(v_user, v_aapl, 10);
    v_total := (v_buy ->> 'total')::numeric;

    perform t.ok(v_buy ->> 'status' = 'pendent', 'compra amb el mercat tancat: queda pendent');
    perform t.is(v_total, 10 * v_price + least(ceil(10 * v_price) / 100, 1.00), 'compra pendent: total estimat = preu aturat × unitats + comissió');
    perform t.is(
        (select reserved_amount from public.orders where id = (v_buy ->> 'order_id')::uuid), v_total,
        'compra pendent: reserva el total estimat'
    );
    perform t.ok(
        (select estimated_price = v_price and estimated_total = v_total from public.orders where id = (v_buy ->> 'order_id')::uuid),
        'compra pendent: desa el preu i el total estimats'
    );
    perform t.is((select balance from public.accounts where user_id = v_user), 10000, 'compra pendent: el saldo no canvia');
    perform t.ok(not exists (select 1 from public.cash_movements where user_id = v_user), 'compra pendent: cap moviment');
    perform t.ok(not exists (select 1 from public.positions where user_id = v_user), 'compra pendent: cap posició');
    perform t.ok(v_buy ->> 'units' = '0' and v_buy ->> 'avg_price' is null, 'compra pendent sense posició: units 0 i avg_price null');

    -- El saldo disponible és el saldo menys les reserves
    perform t.fails(format('select public.buy_asset(%L, %s, 40)', v_user, v_aapl), 'P0003', 'una altra compra pendent que no cap al saldo disponible: P0003');
    perform t.fails(
        format('select public.process_cash_movement(%L, ''retirada'', %s, ''ES** **** 1234'')', v_user, -(10000 - v_total + 0.01)),
        'P0003', 'retirada d''1 cèntim més que el saldo disponible: P0003'
    );
    perform public.process_cash_movement(v_user, 'retirada', -(10000 - v_total), 'ES** **** 1234');
    perform t.is((select balance from public.accounts where user_id = v_user), v_total, 'retirada de tot el saldo disponible: es fa');

    -- Les cripto s'executen a l'instant, també amb la borsa tancada (C4 de US5.7)
    update public.accounts set balance = balance + 200000 where user_id = v_user;
    v_buy := public.buy_asset(v_user, v_btc, 1);
    perform t.ok(v_buy ->> 'status' = 'executada', 'compra de BTC amb la borsa tancada: s''executa');
end $$;

-- --- Venda pendent i unitats lliures (C2) ---

do $$
declare
    v_user uuid := gen_random_uuid();
    v_aapl bigint := (select id from public.assets where ticker = 'AAPL');
    v_sell jsonb;
begin
    insert into auth.users (id) values (v_user);
    update public.accounts set balance = 10000 where user_id = v_user;
    update t.market set open = true;
    perform t.ok(public.buy_asset(v_user, v_aapl, 5) ->> 'status' = 'executada', 'compra amb el mercat obert: s''executa');

    update t.market set open = false;
    v_sell := public.sell_asset(v_user, v_aapl, 3);

    perform t.ok(v_sell ->> 'status' = 'pendent', 'venda amb el mercat tancat: queda pendent');
    perform t.ok(v_sell ->> 'units' = '2', 'venda pendent: en queden 2 de lliures');
    perform t.is((select units from public.positions where user_id = v_user and asset_id = v_aapl), 5, 'venda pendent: la posició no canvia');
    perform t.ok(
        (select reserved_amount is null and estimated_total = (v_sell ->> 'net')::numeric from public.orders where id = (v_sell ->> 'order_id')::uuid),
        'venda pendent: sense reserva de diners i amb el net estimat'
    );
    perform t.fails(format('select public.sell_asset(%L, %s, 3)', v_user, v_aapl), 'P0005', 'una altra venda pendent amb més unitats de les lliures: P0005');

    -- Entre l'obertura i l'execució de les pendents, la venda immediata tampoc pot fer servir les unitats reservades
    update t.market set open = true;
    perform t.fails(format('select public.sell_asset(%L, %s, 3)', v_user, v_aapl), 'P0005', 'venda immediata amb unitats reservades: P0005');
    v_sell := public.sell_asset(v_user, v_aapl, 2);
    perform t.ok(v_sell ->> 'status' = 'executada' and v_sell ->> 'units' = '3', 'venda immediata de les unitats lliures: s''executa');
end $$;

-- --- Token d'un altre usuari ---
--
-- La defensa (42501) era a process_cash_movement, que una ordre pendent no crida

do $$
declare
    v_user uuid := gen_random_uuid();
    v_other uuid := gen_random_uuid();
    v_aapl bigint := (select id from public.assets where ticker = 'AAPL');
begin
    insert into auth.users (id) values (v_user), (v_other);
    update t.market set open = false;
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    perform set_config('request.jwt.claim.sub', v_other::text, true);

    perform t.fails(format('select public.buy_asset(%L, %s, 1)', v_user, v_aapl), '42501', 'compra pendent amb el token d''un altre usuari: 42501');
    perform t.fails(format('select public.sell_asset(%L, %s, 1)', v_user, v_aapl), '42501', 'venda pendent amb el token d''un altre usuari: 42501');

    perform set_config('request.jwt.claim.role', 'service_role', true);
end $$;

-- --- Clau d'idempotència ---

do $$
declare
    v_user uuid := gen_random_uuid();
    v_aapl bigint := (select id from public.assets where ticker = 'AAPL');
    v_msft bigint := (select id from public.assets where ticker = 'MSFT');
    v_key1 uuid := gen_random_uuid();
    v_key2 uuid := gen_random_uuid();
    v_key3 uuid := gen_random_uuid();
    v_key4 uuid := gen_random_uuid();
    v_first jsonb;
    v_again jsonb;
begin
    insert into auth.users (id) values (v_user);
    update public.accounts set balance = 10000 where user_id = v_user;
    update t.market set open = true;

    -- Compra executada repetida
    v_first := public.buy_asset(v_user, v_aapl, 3, v_key1);
    v_again := public.buy_asset(v_user, v_aapl, 3, v_key1);
    perform t.ok(v_first ->> 'replayed' = 'false' and v_again ->> 'replayed' = 'true', 'clau repetida: la segona crida és una repetició');
    perform t.ok(v_again ->> 'order_id' = v_first ->> 'order_id' and v_again ->> 'status' = 'executada', 'compra repetida: torna la mateixa ordre executada');
    perform t.ok(v_again ->> 'total' = v_first ->> 'total' and v_again ->> 'price' = v_first ->> 'price', 'compra repetida: mateix preu i total');
    perform t.is((select count(*) from public.orders where user_id = v_user), 1, 'compra repetida: només una ordre');
    perform t.is((select count(*) from public.cash_movements where user_id = v_user), 1, 'compra repetida: només un moviment');
    perform t.is((select units from public.positions where user_id = v_user and asset_id = v_aapl), 3, 'compra repetida: la posició suma una sola vegada');

    -- Clau d'una altra operació
    perform t.fails(format('select public.buy_asset(%L, %s, 4, %L)', v_user, v_aapl, v_key1), 'P0006', 'mateixa clau amb altres unitats: P0006');
    perform t.fails(format('select public.buy_asset(%L, %s, 3, %L)', v_user, v_msft, v_key1), 'P0006', 'mateixa clau amb un altre actiu: P0006');
    perform t.fails(format('select public.sell_asset(%L, %s, 3, %L)', v_user, v_aapl, v_key1), 'P0006', 'clau d''una compra en una venda: P0006');

    -- Compra pendent repetida
    update t.market set open = false;
    v_first := public.buy_asset(v_user, v_msft, 2, v_key2);
    v_again := public.buy_asset(v_user, v_msft, 2, v_key2);
    perform t.ok(v_again ->> 'order_id' = v_first ->> 'order_id' and v_again ->> 'status' = 'pendent', 'compra pendent repetida: torna la mateixa ordre pendent');
    perform t.ok(v_again ->> 'total' = v_first ->> 'total' and v_again ->> 'price' = v_first ->> 'price', 'compra pendent repetida: mateixos estimats');
    perform t.is(
        (select sum(reserved_amount) from public.orders where user_id = v_user and status = 'pendent'), (v_first ->> 'total')::numeric,
        'compra pendent repetida: reserva una sola vegada'
    );

    -- Venda pendent repetida
    v_first := public.sell_asset(v_user, v_aapl, 2, v_key3);
    v_again := public.sell_asset(v_user, v_aapl, 2, v_key3);
    perform t.ok(v_again ->> 'order_id' = v_first ->> 'order_id' and v_again ->> 'replayed' = 'true', 'venda pendent repetida: torna la mateixa ordre');
    perform t.ok(v_again ->> 'units' = '1' and v_again ->> 'net' = v_first ->> 'net', 'venda pendent repetida: 1 unitat lliure i mateix net');

    -- Venda executada repetida quan ja no queden unitats lliures: torna l'ordre, no P0005
    update t.market set open = true;
    v_first := public.sell_asset(v_user, v_aapl, 1, v_key4);
    v_again := public.sell_asset(v_user, v_aapl, 1, v_key4);
    perform t.ok(v_first ->> 'status' = 'executada' and v_again ->> 'order_id' = v_first ->> 'order_id', 'venda executada repetida sense unitats lliures: torna la mateixa ordre');
    perform t.is((select count(*) from public.cash_movements where user_id = v_user and type = 'venda'), 1, 'venda repetida: només un moviment');

    -- Sense clau, com abans de US6.6
    v_first := public.buy_asset(v_user, v_aapl, 1);
    v_again := public.buy_asset(v_user, v_aapl, 1);
    perform t.ok(v_first ->> 'order_id' <> v_again ->> 'order_id', 'sense clau: cada crida és una ordre nova');
end $$;

-- --- Historial (C3) ---
--
-- Es llegeix com a usuari, amb el RLS de cash_movements, orders i assets. A Supabase, les taules de public donen
-- select a authenticated per defecte; el stub no ho fa.

grant select on public.cash_movements, public.orders, public.assets to authenticated;
create table t.history_ids (user_id uuid, other uuid, pending_buy uuid, pending_sell uuid, rejected uuid);
grant select on t.history_ids to authenticated;

do $$
declare
    v_user uuid := gen_random_uuid();
    v_other uuid := gen_random_uuid();
    v_aapl bigint := (select id from public.assets where ticker = 'AAPL');
    v_pending_buy uuid;
    v_pending_sell uuid;
    v_rejected uuid;
begin
    insert into auth.users (id) values (v_user), (v_other);
    update public.accounts set balance = 10000 where user_id in (v_user, v_other);
    update t.market set open = true;
    perform public.process_cash_movement(v_user, 'ingres', 500);
    perform public.buy_asset(v_user, v_aapl, 3);
    update t.market set open = false;
    v_pending_buy := (public.buy_asset(v_user, v_aapl, 2) ->> 'order_id')::uuid;
    v_pending_sell := (public.sell_asset(v_user, v_aapl, 1) ->> 'order_id')::uuid;
    v_rejected := (public.buy_asset(v_user, v_aapl, 1) ->> 'order_id')::uuid;
    -- Rebuig a l'obertura com el farà #203
    update public.orders
    set status = 'rebutjada', rejection_reason = 'Saldo insuficient en el moment de l''execució.'
    where id = v_rejected;
    perform public.buy_asset(v_other, v_aapl, 1);
    insert into t.history_ids values (v_user, v_other, v_pending_buy, v_pending_sell, v_rejected);

    perform set_config('request.jwt.claim.role', 'authenticated', true);
    perform set_config('request.jwt.claim.sub', v_user::text, true);
end $$;

set local role authenticated;

do $$
declare
    v_ids t.history_ids;
    v_first record;
    v_pending_buy record;
    v_pending_sell record;
    v_rejected record;
    v_bought record;
begin
    select * into v_ids from t.history_ids;

    perform t.is((select count(*) from public.account_history), 5, 'historial: l''usuari veu els seus 5 (ingrés, compra, 2 pendents i 1 rebutjada)');
    perform t.ok(not exists (select 1 from public.account_history where user_id = v_ids.other), 'historial: no hi surt res d''un altre usuari');

    select * into v_first from public.account_history order by is_pending desc, created_at desc, id desc limit 1;
    perform t.ok(v_first.status = 'pendent', 'historial: les pendents van primer');

    select * into v_pending_buy from public.account_history where id = v_ids.pending_buy;
    perform t.ok(
        v_pending_buy.type = 'compra' and v_pending_buy.status = 'pendent' and v_pending_buy.balance_after is null
            and v_pending_buy.order_id = v_ids.pending_buy and v_pending_buy.ticker = 'AAPL' and v_pending_buy.units = 2,
        'historial: compra pendent amb estat, ordre, ticker i unitats, i sense saldo'
    );
    perform t.is(
        v_pending_buy.amount, -(select estimated_total from public.orders where id = v_ids.pending_buy),
        'historial: l''import de la compra pendent és −total estimat'
    );

    select * into v_pending_sell from public.account_history where id = v_ids.pending_sell;
    perform t.ok(v_pending_sell.type = 'venda' and v_pending_sell.amount > 0 and v_pending_sell.balance_after is null, 'historial: venda pendent amb el net estimat positiu i sense saldo');

    select * into v_rejected from public.account_history where id = v_ids.rejected;
    perform t.ok(v_rejected.status = 'rebutjada' and not v_rejected.is_pending, 'historial: la rebutjada té el seu estat i no va amb les pendents');

    select * into v_bought from public.account_history where type = 'compra' and status = 'executada';
    perform t.ok(v_bought.order_id is not null and v_bought.ticker = 'AAPL' and v_bought.balance_after is not null, 'historial: compra executada amb ordre, ticker i saldo');
    perform t.ok((select status from public.account_history where type = 'ingres') = 'executada', 'historial: l''ingrés surt com a executat');
    perform t.is((select count(*) from public.account_history where type = 'compra'), 3, 'historial: el filtre de tipus també s''aplica a les ordres');
end $$;

rollback;
