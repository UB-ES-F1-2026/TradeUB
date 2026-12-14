-- Historial de cartera: reconstrucció, permisos RLS, mostreig i inici del rang.

set client_min_messages = notice;

begin;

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

grant usage on schema public to authenticated;
grant select on public.assets, public.orders, public.positions to authenticated;

do $$
declare
    v_user uuid := '10000000-0000-0000-0000-000000000001';
    v_other uuid := '10000000-0000-0000-0000-000000000002';
    v_without_orders uuid := '10000000-0000-0000-0000-000000000003';
    v_asset bigint := (select id from public.assets where ticker = 'AAPL');
    v_buy_at timestamptz := now() - interval '7 days' + interval '15 minutes';
    v_sell_at timestamptz := now() - interval '7 days' + interval '30 minutes';
    v_buy_movement uuid := gen_random_uuid();
    v_sell_movement uuid := gen_random_uuid();
    v_other_buy_movement uuid := gen_random_uuid();
    v_other_sell_movement uuid := gen_random_uuid();
begin
    insert into auth.users (id) values (v_user), (v_other), (v_without_orders);

    insert into public.positions (user_id, asset_id, units, avg_price)
    values (v_user, v_asset, 1, 10), (v_without_orders, v_asset, 9, 10);

    insert into public.cash_movements (id, user_id, type, amount, balance_after)
    values
        (v_buy_movement, v_user, 'compra', -30, 9970),
        (v_sell_movement, v_user, 'venda', 20, 9990),
        (v_other_buy_movement, v_other, 'compra', -40, 9960),
        (v_other_sell_movement, v_other, 'venda', 40, 10000);

    insert into public.orders (
        user_id, asset_id, side, status, units, price, amount, commission, total,
        executed_at, cash_movement_id
    )
    values
        (v_user, v_asset, 'compra', 'executada', 3, 10, 30, 0, 30, v_buy_at, v_buy_movement),
        (v_user, v_asset, 'venda', 'executada', 2, 10, 20, 0, 20, v_sell_at, v_sell_movement),
        (v_other, v_asset, 'compra', 'executada', 4, 10, 40, 0, 40, v_buy_at, v_other_buy_movement),
        (v_other, v_asset, 'venda', 'executada', 4, 10, 40, 0, 40, v_sell_at, v_other_sell_movement);

    insert into public.orders (
        user_id, asset_id, side, status, units, reserved_amount,
        estimated_price, estimated_total
    )
    values (v_user, v_asset, 'compra', 'pendent', 100, 1000, 10, 1000);
end $$;

set local request.jwt.claim.role = 'authenticated';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

do $$
declare
    v_user uuid := '10000000-0000-0000-0000-000000000001';
    v_other uuid := '10000000-0000-0000-0000-000000000002';
    v_without_orders uuid := '10000000-0000-0000-0000-000000000003';
    v_asset bigint := (select id from public.assets where ticker = 'AAPL');
    v_buy_at timestamptz := now() - interval '7 days' + interval '15 minutes';
    v_sell_at timestamptz := now() - interval '7 days' + interval '30 minutes';
    v_first record;
    v_sold record;
    v_day_start timestamptz;
    v_year_start timestamptz;
    v_range text;
    v_points integer;
begin
    perform pg_temp.ok(
        public.portfolio_history_asset_price(v_asset, now() + interval '1 minute') is null,
        'preu futur: la funció auxiliar no revela cotitzacions futures'
    );

    select * into v_first
    from public.portfolio_history('1S')
    where at = v_buy_at;

    perform pg_temp.ok(v_first.at = v_buy_at, 'inici: comença a la primera ordre executada');
    perform pg_temp.is(
        v_first.value,
        3 * public.portfolio_history_asset_price(v_asset, v_buy_at),
        'unitats: compra posterior i venda posterior es reconstrueixen, sense pendents ni altres usuaris'
    );

    select * into v_sold
    from public.portfolio_history('1S')
    where at = v_sell_at;

    perform pg_temp.is(
        v_sold.value,
        public.portfolio_history_asset_price(v_asset, v_sell_at),
        'unitats: les unitats actuals es mantenen després de la venda'
    );

    perform set_config('request.jwt.claim.sub', v_other::text, true);
    select * into v_first
    from public.portfolio_history('1S')
    where at = v_buy_at;
    perform pg_temp.is(
        v_first.value,
        4 * public.portfolio_history_asset_price(v_asset, v_buy_at),
        'posició liquidada: les ordres permeten reconstruir un actiu sense posició actual'
    );

    perform set_config('request.jwt.claim.sub', v_user::text, true);
    select min(at) into v_day_start from public.portfolio_history('1M');
    perform pg_temp.ok(
        v_day_start = v_buy_at,
        'rang 1M: amb menys d''un mes d''historial, comença a la primera ordre'
    );

    select min(at) into v_year_start from public.portfolio_history('1A');
    perform pg_temp.ok(
        v_year_start = v_buy_at,
        'rang 1A: el mostreig diari comença exactament a la primera ordre'
    );

    -- Rendiment: PostgREST retorna com a màxim 1.000 files, i cada pàgina torna a executar tota la funció. La primera
    -- ordre és de fa gairebé 7 dies: 1D surt sencer, i la resta de rangs es comproven amb el màxim possible de punts.
    select count(*) into v_points from public.portfolio_history('1D');
    perform pg_temp.is(v_points, 721, 'rendiment: 1D té un punt cada 2 minuts');

    reset role;
    update public.orders set executed_at = now() - interval '2 years'
    where user_id = v_user and status = 'executada' and side = 'compra';
    set local role authenticated;

    foreach v_range in array array['1D', '1S', '1M', '1A'] loop
        select count(*) into v_points from public.portfolio_history(v_range);
        perform pg_temp.ok(
            v_points between 1 and 999,
            format('rendiment: %s cap en una sola pàgina de PostgREST (%s punts)', v_range, v_points)
        );
    end loop;

    perform set_config('request.jwt.claim.sub', v_without_orders::text, true);
    perform pg_temp.ok(
        not exists (select 1 from public.portfolio_history('1D')),
        'sense ordres: no es mostra historial encara que hi hagi una posició actual'
    );
end $$;

rollback;
