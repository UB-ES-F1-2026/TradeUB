-- Tests de la targeta simulada (US20.1, #300) contra un Postgres real amb les migracions aplicades: arrodoniment, saldo
-- insuficient, compra en arribar a 1 €, mercat tancat, idempotència, RLS i permisos. Tot va dins d'una transacció que es
-- desfà al final. S'executa amb supabase/tests/run.sh.

set client_min_messages = notice;

begin;

-- El backend crida les funcions amb la clau secreta (service_role)
set local request.jwt.claim.role = 'service_role';

-- Preu fix de 10 € perquè els imports siguin exactes, i el mercat de les accions l'obre i el tanca pg_temp.market
create table pg_temp.market (open boolean not null);
insert into pg_temp.market values (true);

create or replace function public.asset_price(p_asset_id bigint, p_at timestamptz default now())
returns numeric language sql stable as $$ select 10.00 $$;

create or replace function public.market_is_open(p_asset_type text, p_at timestamptz default now())
returns boolean language sql stable as $$ select open from pg_temp.market $$;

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

-- Usuari amb el saldo indicat i la targeta activada amb AAPL. El trigger de auth.users ja li crea el compte
create function pg_temp.card_user(p_balance numeric, p_pending numeric default 0) returns uuid
language plpgsql as $$
declare
    v_user uuid := gen_random_uuid();
begin
    insert into auth.users (id) values (v_user);
    update public.accounts set balance = p_balance where user_id = v_user;
    insert into public.cards (user_id, asset_id, round_up_pending)
    values (v_user, (select id from public.assets where ticker = 'AAPL'), p_pending);
    return v_user;
end $$;

create function pg_temp.balance(p_user uuid) returns numeric
language sql as $$ select balance from public.accounts where user_id = p_user $$;

create function pg_temp.pending(p_user uuid) returns numeric
language sql as $$ select round_up_pending from public.cards where user_id = p_user $$;

-- --- Pagament i arrodoniment (C2) ---

do $$
declare
    v_user uuid := pg_temp.card_user(100);
    v_result jsonb;
    v_movement record;
begin
    v_result := public.pay_with_card(v_user, 'Cafè', 2.40, gen_random_uuid());
    perform pg_temp.is((v_result ->> 'round_up')::numeric, 0.60, 'pagament de 2,40 €: arrodoneix 0,60 €');
    perform pg_temp.is((v_result ->> 'round_up_pending')::numeric, 0.60, 'pagament: retorna l''acumulat');
    perform pg_temp.is((v_result ->> 'balance')::numeric, 97.60, 'pagament: descompta només el pagament, no l''arrodoniment');
    perform pg_temp.ok(v_result -> 'investment' = 'null'::jsonb and not (v_result ->> 'replayed')::boolean, 'pagament: per sota d''1 € no s''inverteix');

    select m.type, m.amount, m.balance_after into v_movement
    from public.card_payments as p join public.cash_movements as m on m.id = p.cash_movement_id
    where p.id = (v_result ->> 'payment_id')::uuid;
    perform pg_temp.ok(
        v_movement.type = 'targeta' and v_movement.amount = -2.40 and v_movement.balance_after = 97.60,
        'pagament: moviment de tipus targeta amb import negatiu'
    );

    v_result := public.pay_with_card(v_user, 'Llibreria', 12.00, gen_random_uuid());
    perform pg_temp.is((v_result ->> 'round_up')::numeric, 0, 'pagament de 12,00 €: un import sense cèntims no arrodoneix');
    perform pg_temp.is(pg_temp.pending(v_user), 0.60, 'pagament de 12,00 €: l''acumulat no canvia');
    perform pg_temp.ok(
        (select count(*) from public.account_history where user_id = v_user and type = 'targeta') = 2,
        'historial: els pagaments hi surten'
    );
end $$;

-- --- Saldo insuficient i errors ---

do $$
declare
    v_user uuid := pg_temp.card_user(5);
    v_no_card uuid := gen_random_uuid();
begin
    insert into auth.users (id) values (v_no_card);

    perform pg_temp.fails(format('select public.pay_with_card(%L, ''Cafè'', 5.01, gen_random_uuid())', v_user), 'P0003', 'saldo insuficient: P0003');
    perform pg_temp.ok(
        pg_temp.balance(v_user) = 5 and pg_temp.pending(v_user) = 0
        and not exists (select 1 from public.card_payments where user_id = v_user)
        and not exists (select 1 from public.cash_movements where user_id = v_user),
        'saldo insuficient: no es desa res, tampoc l''arrodoniment'
    );
    perform public.pay_with_card(v_user, 'Cafè', 5.00, gen_random_uuid());
    perform pg_temp.is(pg_temp.balance(v_user), 0, 'es pot pagar amb tot el saldo');

    perform pg_temp.fails(format('select public.pay_with_card(%L, ''Cafè'', 1, gen_random_uuid())', v_no_card), 'P0010', 'sense targeta activada: P0010');
    perform pg_temp.fails(format('select public.pay_with_card(%L, ''Cafè'', 0, gen_random_uuid())', v_user), '22023', 'import de 0: 22023');
    perform pg_temp.fails(format('select public.pay_with_card(%L, ''Cafè'', -3, gen_random_uuid())', v_user), '22023', 'import negatiu: 22023');
    perform pg_temp.fails(format('select public.pay_with_card(%L, ''Cafè'', 1.234, gen_random_uuid())', v_user), '22023', 'import amb 3 decimals: 22023');
    perform pg_temp.fails(format('select public.process_cash_movement(%L, ''targeta'', 3)', v_user), '22023', 'un moviment de targeta no pot ser positiu: 22023');
end $$;

-- --- Inversió en arribar a 1 € (C3) ---

do $$
declare
    v_user uuid := pg_temp.card_user(100);
    v_result jsonb;
    v_order public.orders%rowtype;
begin
    perform public.pay_with_card(v_user, 'Cafè', 2.40, gen_random_uuid());
    -- 0,60 + 0,75 = 1,35 €
    v_result := public.pay_with_card(v_user, 'Forn', 3.25, gen_random_uuid());

    select * into v_order from public.orders where user_id = v_user;
    perform pg_temp.ok(
        v_order.id = (v_result #>> '{investment,order_id}')::uuid and v_order.status = 'executada' and v_order.side = 'compra',
        'acumulat d''1,35 €: es crea una compra executada'
    );
    perform pg_temp.is(v_order.requested_amount, 1.35, 'inversió: s''inverteix tot l''acumulat');
    perform pg_temp.is(v_order.units, 0.135, 'inversió: les unitats surten de l''import i el preu');
    perform pg_temp.is((v_result #>> '{investment,amount}')::numeric, 1.35, 'inversió: el pagament retorna l''import invertit');
    perform pg_temp.is((v_result ->> 'round_up_pending')::numeric, 0, 'inversió: es resta de l''acumulat');
    -- 100 − 2,40 − 3,25 − 1,35 − 0,02 de comissió
    perform pg_temp.is((v_result ->> 'balance')::numeric, 92.98, 'inversió: el saldo paga la compra i la comissió');

    v_user := pg_temp.card_user(100, 0.40);
    v_result := public.pay_with_card(v_user, 'Cafè', 2.40, gen_random_uuid());
    perform pg_temp.is((v_result #>> '{investment,amount}')::numeric, 1.00, 'acumulat d''1,00 € just: també s''inverteix');
end $$;

-- --- Saldo per al pagament però no per a la inversió ---

do $$
declare
    v_user uuid := pg_temp.card_user(3, 0.90);
    v_result jsonb;
begin
    v_result := public.pay_with_card(v_user, 'Cafè', 2.40, gen_random_uuid());
    perform pg_temp.ok(
        v_result -> 'investment' = 'null'::jsonb and pg_temp.balance(v_user) = 0.60,
        'sense saldo per a la inversió: el pagament es fa i no es compra res'
    );
    perform pg_temp.is(pg_temp.pending(v_user), 1.50, 'sense saldo per a la inversió: l''acumulat es conserva');

    update public.accounts set balance = 50 where user_id = v_user;
    v_result := public.pay_with_card(v_user, 'Cafè', 1.00, gen_random_uuid());
    perform pg_temp.is((v_result #>> '{investment,amount}')::numeric, 1.50, 'amb saldo, el pagament següent inverteix l''acumulat');
end $$;

-- --- Mercat tancat ---

do $$
declare
    v_user uuid := pg_temp.card_user(100, 0.80);
    v_result jsonb;
begin
    update pg_temp.market set open = false;
    v_result := public.pay_with_card(v_user, 'Cafè', 2.40, gen_random_uuid());
    perform pg_temp.ok(v_result #>> '{investment,status}' = 'pendent', 'mercat tancat: la compra queda pendent');
    perform pg_temp.is(pg_temp.pending(v_user), 0, 'mercat tancat: l''acumulat ja s''ha restat');
    perform pg_temp.is(pg_temp.balance(v_user), 97.60, 'mercat tancat: només es descompta el pagament');
    perform pg_temp.fails(
        format('select public.pay_with_card(%L, ''Hotel'', 97.00, gen_random_uuid())', v_user), 'P0003',
        'mercat tancat: un pagament no pot gastar la reserva de la compra pendent'
    );
    update pg_temp.market set open = true;
end $$;

-- --- Idempotència ---

do $$
declare
    v_user uuid := pg_temp.card_user(100, 0.80);
    v_other uuid := pg_temp.card_user(100);
    v_key uuid := gen_random_uuid();
    v_first jsonb;
    v_again jsonb;
begin
    v_first := public.pay_with_card(v_user, 'Cafè', 2.40, v_key);
    v_again := public.pay_with_card(v_user, 'Cafè', 2.40, v_key);
    perform pg_temp.ok(
        (v_again ->> 'replayed')::boolean and v_again - 'replayed' = v_first - 'replayed',
        'clau repetida: torna el mateix pagament i la mateixa inversió'
    );
    perform pg_temp.ok(
        (select count(*) from public.card_payments where user_id = v_user) = 1
        and (select count(*) from public.orders where user_id = v_user) = 1
        and pg_temp.balance(v_user) = (v_first ->> 'balance')::numeric,
        'clau repetida: no es cobra ni s''inverteix dues vegades'
    );
    perform pg_temp.fails(format('select public.pay_with_card(%L, ''Cafè'', 2.50, %L)', v_user, v_key), 'P0006', 'la mateixa clau amb un altre import: P0006');
    perform pg_temp.fails(format('select public.pay_with_card(%L, ''Forn'', 2.40, %L)', v_user, v_key), 'P0006', 'la mateixa clau amb un altre comerç: P0006');
    v_again := public.pay_with_card(v_other, 'Cafè', 2.40, v_key);
    perform pg_temp.ok(not (v_again ->> 'replayed')::boolean, 'la mateixa clau d''un altre usuari és un pagament nou');

    -- --- Token d'un altre usuari i RLS ---
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    perform set_config('request.jwt.claim.sub', v_other::text, true);
    perform pg_temp.fails(format('select public.pay_with_card(%L, ''Cafè'', 1, gen_random_uuid())', v_user), '42501', 'amb el token d''un altre usuari: 42501');
end $$;

-- A Supabase, authenticated ja té aquests permisos per defecte
grant usage on schema public, auth to authenticated;
grant select on public.cards, public.card_payments to authenticated;
set local role authenticated;

do $$
begin
    if (select count(*) from public.cards) <> 1 or (select count(*) from public.card_payments) <> 1 then
        raise exception 'not ok - RLS: un usuari només llegeix la seva targeta i els seus pagaments';
    end if;
    raise notice 'ok - RLS: un usuari només llegeix la seva targeta i els seus pagaments';
end $$;

reset role;

-- --- Permisos ---

do $$
begin
    perform pg_temp.ok(not has_function_privilege('authenticated', 'public.pay_with_card(uuid, text, numeric, uuid)', 'execute'), 'permisos: authenticated no pot executar pay_with_card');
    perform pg_temp.ok(has_function_privilege('service_role', 'public.pay_with_card(uuid, text, numeric, uuid)', 'execute'), 'permisos: service_role pot executar pay_with_card');
    perform pg_temp.ok(
        not has_table_privilege('authenticated', 'public.cards', 'insert, update, delete')
        and not has_table_privilege('authenticated', 'public.card_payments', 'insert, update, delete'),
        'permisos: authenticated no pot escriure a cards ni a card_payments'
    );
end $$;

rollback;
