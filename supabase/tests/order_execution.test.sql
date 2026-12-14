-- Tests de l'execució de les ordres pendents a l'obertura (US6.6, #203) contra un Postgres real amb les migracions
-- aplicades: la següent obertura del mercat, l'execució al preu de l'obertura, el rebuig per saldo insuficient i les
-- ordres que encara no toquen. pg_cron no hi és: execute_due_orders es crida directament. Tot va dins d'una
-- transacció que es desfà al final. S'executa amb supabase/tests/run.sh.
--
-- Els instants van en hora de Madrid. execute_due_orders compara amb now(), que no es pot moure: les ordres que han
-- de tocar es creen pendents i se'ls posa un created_at del divendres 27/11/2026 a les 23:30, amb l'obertura el
-- dilluns 30/11 a les 7:30.

set client_min_messages = notice;

begin;

-- El backend i pg_cron criden les funcions amb permisos de servidor (service_role)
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

-- buy_asset i sell_asset fan servir now(). Dins d'aquesta transacció, el mercat de les accions i els ETF l'obre i el
-- tanca pg_temp.market, per crear les ordres pendents; les cripto cotitzen sempre
create table pg_temp.market (open boolean not null);
insert into pg_temp.market values (false);

create or replace function public.market_is_open(p_asset_type text, p_at timestamptz default now())
returns boolean language sql stable as $$
    select case when p_asset_type = 'cripto' then true else (select open from pg_temp.market) end
$$;

-- --- Següent obertura ---

do $$
begin
    perform pg_temp.ok(public.next_market_open('accio', pg_temp.at('2026-11-30 06:00:00')) = pg_temp.at('2026-11-30 07:30:00'), 'obertura: dilluns a les 6:00, la d''aquell dilluns');
    perform pg_temp.ok(public.next_market_open('accio', pg_temp.at('2026-11-30 07:29:59')) = pg_temp.at('2026-11-30 07:30:00'), 'obertura: dilluns a les 7:29:59, el segon següent');
    perform pg_temp.ok(public.next_market_open('etf', pg_temp.at('2026-11-30 10:00:00')) = pg_temp.at('2026-12-01 07:30:00'), 'obertura: amb el mercat obert, la del dia següent');
    perform pg_temp.ok(public.next_market_open('accio', pg_temp.at('2026-12-01 23:00:00')) = pg_temp.at('2026-12-02 07:30:00'), 'obertura: dimarts a les 23:00, dimecres');
    perform pg_temp.ok(public.next_market_open('accio', pg_temp.at('2026-12-04 23:30:00')) = pg_temp.at('2026-12-07 07:30:00'), 'obertura: divendres a la nit, dilluns');
    perform pg_temp.ok(public.next_market_open('accio', pg_temp.at('2026-12-05 12:00:00')) = pg_temp.at('2026-12-07 07:30:00'), 'obertura: dissabte, dilluns');
    perform pg_temp.ok(public.next_market_open('accio', pg_temp.at('2026-12-06 23:59:59')) = pg_temp.at('2026-12-07 07:30:00'), 'obertura: diumenge a les 23:59:59, dilluns');
    -- Canvi d'hora: l'obertura és a les 7:30 hora local, abans i després
    perform pg_temp.ok(public.next_market_open('accio', pg_temp.at('2026-03-27 23:30:00')) = pg_temp.at('2026-03-30 07:30:00'), 'obertura: cap de setmana del canvi a l''hora d''estiu, dilluns a les 7:30');
    perform pg_temp.ok(public.next_market_open('accio', pg_temp.at('2026-10-24 12:00:00')) = pg_temp.at('2026-10-26 07:30:00'), 'obertura: cap de setmana del canvi a l''hora d''hivern, dilluns a les 7:30');
    perform pg_temp.ok(public.next_market_open('cripto', pg_temp.at('2026-12-05 12:00:00')) = pg_temp.at('2026-12-05 12:00:00'), 'obertura: les cripto sempre cotitzen');
end $$;

-- --- Execució a l'obertura (C5, C6) ---

do $$
declare
    v_buyer uuid := gen_random_uuid();
    v_poor uuid := gen_random_uuid();
    v_idle uuid := gen_random_uuid();
    v_aapl bigint := (select id from public.assets where ticker = 'AAPL');
    v_msft bigint := (select id from public.assets where ticker = 'MSFT');
    v_friday timestamptz := pg_temp.at('2026-11-27 23:30:00');
    v_opening timestamptz := pg_temp.at('2026-11-30 07:30:00');
    v_first_buy uuid;
    v_second_buy uuid;
    v_sell uuid;
    v_not_yet uuid;
    v_rejected uuid;
    v_order record;
begin
    insert into auth.users (id) values (v_buyer), (v_poor), (v_idle);

    -- v_buyer: 2 MSFT comprats amb el mercat obert, dues compres pendents d'AAPL i una venda pendent de MSFT
    update public.accounts set balance = 6000 where user_id = v_buyer;
    update pg_temp.market set open = true;
    perform public.buy_asset(v_buyer, v_msft, 2);
    update pg_temp.market set open = false;
    v_first_buy := (public.buy_asset(v_buyer, v_aapl, 10) ->> 'order_id')::uuid;
    v_second_buy := (public.buy_asset(v_buyer, v_aapl, 9) ->> 'order_id')::uuid;
    v_sell := (public.sell_asset(v_buyer, v_msft, 1) ->> 'order_id')::uuid;
    v_not_yet := (public.buy_asset(v_buyer, v_aapl, 1) ->> 'order_id')::uuid;
    update public.orders set created_at = v_friday where id = v_first_buy;
    update public.orders set created_at = v_friday + interval '1 minute' where id = v_second_buy;
    update public.orders set created_at = v_friday + interval '2 minutes' where id = v_sell;

    -- v_poor: una compra pendent amb una reserva massa petita: a l'obertura no hi cap
    update public.accounts set balance = 100 where user_id = v_poor;
    insert into public.orders (user_id, asset_id, side, status, units, reserved_amount, estimated_price, estimated_total, created_at)
    values (v_poor, v_aapl, 'compra', 'pendent', 10, 100, 9.90, 100, v_friday)
    returning id into v_rejected;

    perform pg_temp.is(public.execute_due_orders(v_idle), 0, 'execució: un usuari sense pendents no en té cap');
    perform pg_temp.is(public.execute_due_orders(), 4, 'execució: processa les 4 ordres que ja han tingut l''obertura');

    select * into v_order from public.orders where id = v_first_buy;
    perform pg_temp.ok(v_order.status = 'executada', 'compra pendent: s''executa');
    perform pg_temp.is(v_order.price, public.asset_price(v_aapl, v_opening), 'compra pendent: al preu de l''obertura');
    perform pg_temp.ok(v_order.executed_at = v_opening, 'compra pendent: executed_at és l''instant de l''obertura');
    perform pg_temp.is(v_order.total, v_order.amount + v_order.commission, 'compra executada: total = import + comissió');
    perform pg_temp.is(v_order.commission, least(ceil(v_order.amount) / 100, 1.00), 'compra executada: la comissió de sempre');
    perform pg_temp.ok(v_order.cash_movement_id is not null and v_order.rejection_reason is null, 'compra executada: amb el seu moviment i sense motiu de rebuig');
    perform pg_temp.ok(v_order.estimated_total is not null and v_order.reserved_amount is not null, 'compra executada: conserva els estimats i la reserva');
    perform pg_temp.ok(v_order.avg_price_at_execution is null, 'compra executada: primera compra de l''actiu, sense preu mitjà anterior');

    perform pg_temp.ok((select status from public.orders where id = v_second_buy) = 'executada', 'segona compra pendent: també s''executa');
    perform pg_temp.is(
        (select units from public.positions where user_id = v_buyer and asset_id = v_aapl), 19,
        'posició: suma les unitats de les dues compres'
    );

    select * into v_order from public.orders where id = v_sell;
    perform pg_temp.ok(v_order.status = 'executada' and v_order.executed_at = v_opening, 'venda pendent: s''executa a l''obertura');
    perform pg_temp.is(v_order.total, v_order.amount - v_order.commission, 'venda executada: total = import net');
    perform pg_temp.is((select units from public.positions where user_id = v_buyer and asset_id = v_msft), 1, 'venda executada: la posició baixa');

    perform pg_temp.ok((select status from public.orders where id = v_not_yet) = 'pendent', 'ordre d''ara: no ha tingut l''obertura i continua pendent');
    perform pg_temp.is(
        (select balance from public.accounts where user_id = v_buyer),
        6000
            - (select sum(total) from public.orders where user_id = v_buyer and side = 'compra' and status = 'executada')
            + (select sum(total) from public.orders where user_id = v_buyer and side = 'venda' and status = 'executada'),
        'saldo: el d''abans menys les compres i més la venda, cap reserva cobrada'
    );

    select * into v_order from public.orders where id = v_rejected;
    perform pg_temp.ok(v_order.status = 'rebutjada', 'compra sense saldo a l''obertura: rebutjada');
    perform pg_temp.ok(v_order.rejection_reason = 'Saldo insuficient en el moment de l''execució.', 'compra rebutjada: amb el motiu');
    perform pg_temp.ok(v_order.cash_movement_id is null and v_order.executed_at is null, 'compra rebutjada: sense moviment ni execució');
    perform pg_temp.is((select balance from public.accounts where user_id = v_poor), 100, 'compra rebutjada: el saldo no canvia');
    perform pg_temp.ok(not exists (select 1 from public.orders where user_id = v_poor and status = 'pendent'), 'compra rebutjada: la reserva queda alliberada');

    perform pg_temp.is(public.execute_due_orders(), 0, 'execució: una segona crida no troba res per executar');
end $$;

-- --- La reserva de la mateixa ordre compta ---
--
-- Amb el saldo disponible a zero, una compra que hi cap exactament amb la seva pròpia reserva s'executa: l'ordre es
-- marca rebutjada abans de cobrar, i la seva reserva ja no resta. Amb un cèntim menys de saldo, es rebutja.

do $$
declare
    v_exact uuid := gen_random_uuid();
    v_short uuid := gen_random_uuid();
    v_aapl bigint := (select id from public.assets where ticker = 'AAPL');
    v_opening timestamptz := pg_temp.at('2026-11-30 07:30:00');
    v_cost numeric := 4 * public.asset_price(v_aapl, pg_temp.at('2026-11-30 07:30:00'));
    v_total numeric := v_cost + least(ceil(v_cost) / 100, 1.00);
    v_exact_order uuid;
    v_short_order uuid;
begin
    insert into auth.users (id) values (v_exact), (v_short);
    update public.accounts set balance = v_total where user_id = v_exact;
    update public.accounts set balance = v_total - 0.01 where user_id = v_short;

    insert into public.orders (user_id, asset_id, side, status, units, reserved_amount, estimated_price, estimated_total, created_at)
    values (v_exact, v_aapl, 'compra', 'pendent', 4, v_total, v_cost / 4, v_total, pg_temp.at('2026-11-27 23:30:00'))
    returning id into v_exact_order;
    insert into public.orders (user_id, asset_id, side, status, units, reserved_amount, estimated_price, estimated_total, created_at)
    values (v_short, v_aapl, 'compra', 'pendent', 4, v_total - 0.01, v_cost / 4, v_total - 0.01, pg_temp.at('2026-11-27 23:30:00'))
    returning id into v_short_order;

    perform public.execute_due_orders(v_exact);
    perform public.execute_due_orders(v_short);

    perform pg_temp.ok((select status from public.orders where id = v_exact_order) = 'executada', 'reserva pròpia: amb el disponible a zero, la compra que hi cap justa s''executa');
    perform pg_temp.is((select balance from public.accounts where user_id = v_exact), 0, 'reserva pròpia: el saldo queda a zero');
    perform pg_temp.ok((select status from public.orders where id = v_short_order) = 'rebutjada', 'reserva pròpia: amb un cèntim menys, es rebutja');
end $$;

-- --- Permisos ---

do $$
begin
    perform pg_temp.ok(
        not has_function_privilege('authenticated', 'public.execute_due_orders(uuid)', 'execute'),
        'permisos: authenticated no pot executar execute_due_orders'
    );
    perform pg_temp.ok(
        not has_function_privilege('authenticated', 'public.apply_buy(uuid, bigint, numeric, numeric, uuid)', 'execute'),
        'permisos: authenticated no pot executar apply_buy'
    );
    perform pg_temp.ok(
        has_function_privilege('service_role', 'public.execute_due_orders(uuid)', 'execute'),
        'permisos: service_role pot executar execute_due_orders'
    );
end $$;

rollback;
