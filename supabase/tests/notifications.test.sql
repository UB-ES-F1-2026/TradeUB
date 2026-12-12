-- Tests dels avisos de la Bústia (US11.1, #225) contra un Postgres real amb les migracions aplicades: els avisos de
-- les ordres pendents que s'executen, es rebutgen o es cancel·len, els que no se'n generen, el de la contrasenya i el
-- RLS. El trigger del PIN no es prova aquí: run.sh no crea la taula del PIN. Tot va dins d'una transacció que es desfà
-- al final. S'executa amb supabase/tests/run.sh.

set client_min_messages = notice;

begin;

-- El backend i pg_cron criden les funcions amb la clau secreta (service_role)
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

-- Instant en hora de Madrid
create function pg_temp.at(p_local text) returns timestamptz
language sql as $$ select (p_local::timestamp) at time zone 'Europe/Madrid' $$;

-- El trigger dels avisos d'ordres és diferit: s'executa en confirmar la transacció, i aquí es desfà tot. Les crides
-- fan "set constraints all immediate" per executar els events pendents, com en confirmar, i el tornen a diferir.

-- Avisos d'un usuari, en text: "kind" o "kind:order_id"
create function pg_temp.kinds(p_user uuid) returns text[]
language sql as $$
    select coalesce(array_agg(kind || coalesce(':' || order_id, '') order by created_at, kind), '{}')
    from public.notifications where user_id = p_user
$$;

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
    v_poor uuid := gen_random_uuid();
    v_other uuid := gen_random_uuid();
    v_aapl bigint := (select id from public.assets where ticker = 'AAPL');
    v_msft bigint := (select id from public.assets where ticker = 'MSFT');
    v_executed uuid;
    v_due uuid;
    v_cancelled uuid;
    v_rejected uuid;
begin
    insert into auth.users (id) values (v_user), (v_poor), (v_other);
    update public.accounts set balance = 10000 where user_id in (v_user, v_poor, v_other);

    -- --- Ordres que no generen avís ---
    v_executed := (public.buy_asset(v_user, v_msft, 2) ->> 'order_id')::uuid;
    perform pg_temp.ok(pg_temp.kinds(v_user) = '{}', 'una ordre executada al moment amb el mercat obert no genera cap avís');

    update pg_temp.market set open = false;
    v_due := (public.buy_asset(v_user, v_aapl, 1) ->> 'order_id')::uuid;
    v_cancelled := (public.sell_asset(v_user, v_msft, 2) ->> 'order_id')::uuid;
    perform pg_temp.ok(pg_temp.kinds(v_user) = '{}', 'crear una ordre pendent no genera cap avís');

    -- --- Execució a l'obertura (C1) ---
    update public.orders set created_at = pg_temp.at('2026-11-27 23:30:00') where id = v_due;
    perform public.execute_due_orders(v_user);
    set constraints all immediate;
    set constraints all deferred;
    perform pg_temp.ok((select status from public.orders where id = v_due) = 'executada', 'abans: la compra pendent s''executa a l''obertura');
    -- execute_due_orders primer la marca 'rebutjada' i després 'executada': només ha de quedar l'avís d'execució
    perform pg_temp.ok(pg_temp.kinds(v_user) = array['ordre_executada:' || v_due], 'compra pendent executada: només un avís ordre_executada amb l''ordre, cap de rebuig');
    perform pg_temp.ok(
        (select read_at is null and created_at is not null from public.notifications where order_id = v_due),
        'l''avís nou no està llegit'
    );

    -- --- Cancel·lació (US6.7) ---
    perform public.cancel_order(v_user, v_cancelled);
    set constraints all immediate;
    set constraints all deferred;
    perform pg_temp.ok(
        (select count(*) from public.notifications where user_id = v_user and kind = 'ordre_cancellada' and order_id = v_cancelled) = 1,
        'ordre pendent cancel·lada: un avís ordre_cancellada amb l''ordre'
    );

    -- --- Rebuig a l'obertura ---
    v_rejected := (public.buy_asset(v_poor, v_aapl, 1) ->> 'order_id')::uuid;
    update public.accounts set balance = 0 where user_id = v_poor;
    update public.orders set created_at = pg_temp.at('2026-11-27 23:30:00') where id = v_rejected;
    perform public.execute_due_orders(v_poor);
    set constraints all immediate;
    set constraints all deferred;
    perform pg_temp.ok((select status from public.orders where id = v_rejected) = 'rebutjada', 'abans: la compra pendent sense saldo es rebutja');
    perform pg_temp.ok(pg_temp.kinds(v_poor) = array['ordre_rebutjada:' || v_rejected], 'ordre pendent rebutjada: un avís ordre_rebutjada amb l''ordre');

    -- Cada usuari només té els seus avisos
    perform pg_temp.ok(pg_temp.kinds(v_other) = '{}', 'un altre usuari no rep cap avís');

    -- --- Contrasenya ---
    update auth.users set encrypted_password = 'hash-1' where id = v_other;
    perform pg_temp.ok(pg_temp.kinds(v_other) = '{}', 'posar la primera contrasenya no genera cap avís');
    update auth.users set encrypted_password = 'hash-2' where id = v_other;
    perform pg_temp.ok(pg_temp.kinds(v_other) = array['contrasenya_canviada'], 'canviar la contrasenya: un avís contrasenya_canviada sense ordre');
    update auth.users set encrypted_password = 'hash-2' where id = v_other;
    perform pg_temp.ok(pg_temp.kinds(v_other) = array['contrasenya_canviada'], 'desar la mateixa contrasenya no genera cap avís');

    -- --- Checks ---
    perform pg_temp.fails(
        format('insert into public.notifications (user_id, kind) values (%L, ''ordre_executada'')', v_user), '23514',
        'check: un avís d''ordre sense ordre'
    );
    perform pg_temp.fails(
        format('insert into public.notifications (user_id, kind, order_id) values (%L, ''pin_canviat'', %L)', v_user, v_due), '23514',
        'check: un avís de seguretat amb ordre'
    );
    perform pg_temp.fails(
        format('insert into public.notifications (user_id, kind) values (%L, ''altre'')', v_user), '23514',
        'check: un kind desconegut'
    );

    -- --- RLS ---
    perform set_config('test.user', v_user::text, true);
end $$;

-- Des del navegador (rol authenticated) l'usuari només veu els seus avisos i no en pot escriure cap
do $$
begin
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    perform set_config('request.jwt.claim.sub', current_setting('test.user'), true);
end $$;
set local role authenticated;
do $$
declare
    v_user uuid := current_setting('test.user')::uuid;
begin
    if (select count(*) from public.notifications) <> 2
        or exists (select 1 from public.notifications where user_id <> v_user) then
        raise exception 'not ok - RLS: l''usuari veu només els seus 2 avisos';
    end if;
    raise notice 'ok - RLS: l''usuari veu només els seus 2 avisos';
    begin
        update public.notifications set read_at = now();
        raise exception 'not ok - RLS: el client no pot marcar avisos com a llegits';
    exception when insufficient_privilege then
        raise notice 'ok - RLS: el client no pot marcar avisos com a llegits';
    end;
    begin
        insert into public.notifications (user_id, kind) values (v_user, 'pin_canviat');
        raise exception 'not ok - RLS: el client no pot crear avisos';
    exception when insufficient_privilege then
        raise notice 'ok - RLS: el client no pot crear avisos';
    end;
    begin
        delete from public.notifications;
        raise exception 'not ok - RLS: el client no pot esborrar avisos';
    exception when insufficient_privilege then
        raise notice 'ok - RLS: el client no pot esborrar avisos';
    end;
end $$;
reset role;

rollback;
