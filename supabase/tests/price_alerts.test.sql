-- Tests de les alertes de preu (US15.1, #298) contra un Postgres real amb les migracions aplicades: quines alertes
-- dispara check_price_alerts, l'avís 'alerta_preu' que se'n crea, els checks i el RLS. Tot va dins d'una transacció
-- que es desfà al final. S'executa amb supabase/tests/run.sh.
--
-- asset_price és determinista i now() no canvia dins de la transacció: els objectius es posen al voltant del preu
-- d'ara, i així no cal tocar la fórmula.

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

-- Crea una alerta i en retorna l'id
create function pg_temp.alert(p_user uuid, p_asset bigint, p_target numeric, p_direction text) returns uuid
language sql as $$
    insert into public.price_alerts (user_id, asset_id, target_price, direction)
    values (p_user, p_asset, p_target, p_direction)
    returning id
$$;

create function pg_temp.fired(p_alert uuid) returns boolean
language sql as $$ select triggered_at is not null from public.price_alerts where id = p_alert $$;

do $$
declare
    v_user uuid := gen_random_uuid();
    v_other uuid := gen_random_uuid();
    v_aapl bigint := (select id from public.assets where ticker = 'AAPL');
    v_msft bigint := (select id from public.assets where ticker = 'MSFT');
    v_price numeric := public.asset_price((select id from public.assets where ticker = 'AAPL'), now());
    v_msft_price numeric := public.asset_price((select id from public.assets where ticker = 'MSFT'), now());
    v_rise_reached uuid;
    v_rise_waiting uuid;
    v_fall_reached uuid;
    v_fall_waiting uuid;
    v_msft_waiting uuid;
    v_old uuid;
    v_other_alert uuid;
begin
    insert into auth.users (id) values (v_user), (v_other);

    -- --- Comprovació (C2) ---
    -- 'puja': es dispara quan el preu arriba a l'objectiu o el passa
    v_rise_reached := pg_temp.alert(v_user, v_aapl, v_price, 'puja');
    v_rise_waiting := pg_temp.alert(v_user, v_aapl, v_price + 0.01, 'puja');
    -- 'baixa': es dispara quan el preu baixa fins a l'objectiu o per sota
    v_fall_reached := pg_temp.alert(v_user, v_aapl, v_price, 'baixa');
    v_fall_waiting := pg_temp.alert(v_user, v_aapl, v_price - 0.01, 'baixa');
    -- Cada actiu amb el seu preu
    v_msft_waiting := pg_temp.alert(v_user, v_msft, v_msft_price + 0.01, 'puja');
    -- Una alerta ja disparada no es torna a disparar
    insert into public.price_alerts (user_id, asset_id, target_price, direction, triggered_at)
    values (v_user, v_aapl, v_price, 'puja', now() - interval '1 day')
    returning id into v_old;
    v_other_alert := pg_temp.alert(v_other, v_aapl, v_price + 0.01, 'puja');

    perform pg_temp.ok(
        not exists (select 1 from public.notifications where kind = 'alerta_preu'),
        'crear una alerta no genera cap avís'
    );

    perform pg_temp.ok(public.check_price_alerts() = 2, 'check_price_alerts retorna quantes alertes ha disparat');
    perform pg_temp.ok(pg_temp.fired(v_rise_reached), 'una alerta ''puja'' es dispara si el preu arriba a l''objectiu');
    perform pg_temp.ok(not pg_temp.fired(v_rise_waiting), 'una alerta ''puja'' no es dispara per sota de l''objectiu');
    perform pg_temp.ok(pg_temp.fired(v_fall_reached), 'una alerta ''baixa'' es dispara si el preu baixa fins a l''objectiu');
    perform pg_temp.ok(not pg_temp.fired(v_fall_waiting), 'una alerta ''baixa'' no es dispara per sobre de l''objectiu');
    perform pg_temp.ok(not pg_temp.fired(v_msft_waiting), 'cada alerta es compara amb el preu del seu actiu');
    perform pg_temp.ok(
        (select triggered_at from public.price_alerts where id = v_rise_reached) = now(),
        'triggered_at és l''instant de la comprovació'
    );
    perform pg_temp.ok(
        (select triggered_at from public.price_alerts where id = v_old) = now() - interval '1 day',
        'una alerta ja disparada no canvia'
    );

    -- --- Avís a la Bústia ---
    perform pg_temp.ok(
        (select array_agg(price_alert_id order by price_alert_id) from public.notifications where kind = 'alerta_preu')
            = (select array_agg(id order by id) from unnest(array[v_rise_reached, v_fall_reached]) as id),
        'un avís alerta_preu per cada alerta disparada, cap per a la que ja ho estava'
    );
    perform pg_temp.ok(
        (select bool_and(user_id = v_user and order_id is null and read_at is null)
         from public.notifications where kind = 'alerta_preu'),
        'l''avís és de l''usuari de l''alerta, sense ordre i sense llegir'
    );

    perform pg_temp.ok(public.check_price_alerts() = 0, 'una segona comprovació no torna a disparar res');
    perform pg_temp.ok(
        (select count(*) from public.notifications where kind = 'alerta_preu') = 2,
        'una segona comprovació no repeteix cap avís'
    );

    -- --- Checks ---
    perform pg_temp.fails(
        format('insert into public.price_alerts (user_id, asset_id, target_price, direction) values (%L, %s, 0, ''puja'')', v_user, v_aapl),
        '23514', 'check: el preu objectiu ha de ser positiu'
    );
    perform pg_temp.fails(
        format('insert into public.price_alerts (user_id, asset_id, target_price, direction) values (%L, %s, 10, ''altre'')', v_user, v_aapl),
        '23514', 'check: la direcció és ''puja'' o ''baixa'''
    );
    perform pg_temp.fails(
        format('insert into public.notifications (user_id, kind) values (%L, ''alerta_preu'')', v_user),
        '23514', 'check: un avís d''alerta sense alerta'
    );
    perform pg_temp.fails(
        format('insert into public.notifications (user_id, kind, price_alert_id) values (%L, ''pin_canviat'', %L)', v_user, v_rise_waiting),
        '23514', 'check: un altre avís amb alerta'
    );

    -- --- RLS ---
    perform set_config('test.user', v_user::text, true);
end $$;

-- Des del navegador (rol authenticated) l'usuari només veu les seves alertes, no en pot escriure cap i no pot
-- disparar-les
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
    if (select count(*) from public.price_alerts) <> 6
        or exists (select 1 from public.price_alerts where user_id <> v_user) then
        raise exception 'not ok - RLS: l''usuari veu només les seves 6 alertes';
    end if;
    raise notice 'ok - RLS: l''usuari veu només les seves 6 alertes';
    begin
        insert into public.price_alerts (user_id, asset_id, target_price, direction)
        values (v_user, (select asset_id from public.price_alerts limit 1), 10, 'puja');
        raise exception 'not ok - RLS: el client no pot crear alertes';
    exception when insufficient_privilege then
        raise notice 'ok - RLS: el client no pot crear alertes';
    end;
    begin
        update public.price_alerts set triggered_at = now();
        raise exception 'not ok - RLS: el client no pot disparar alertes';
    exception when insufficient_privilege then
        raise notice 'ok - RLS: el client no pot disparar alertes';
    end;
    begin
        delete from public.price_alerts;
        raise exception 'not ok - RLS: el client no pot esborrar alertes';
    exception when insufficient_privilege then
        raise notice 'ok - RLS: el client no pot esborrar alertes';
    end;
    begin
        perform public.check_price_alerts();
        raise exception 'not ok - el client no pot executar check_price_alerts';
    exception when insufficient_privilege then
        raise notice 'ok - el client no pot executar check_price_alerts';
    end;
end $$;
reset role;

rollback;
