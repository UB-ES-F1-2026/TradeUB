-- US6.6 (#203): execució de les ordres pendents a l'obertura del mercat.
--
-- Les ordres que #202 deixa pendents amb el mercat tancat s'executen a la primera obertura (7:30, hora de Madrid, del
-- dia feiner següent), al preu d'aquell instant. Si la compra ja no cap al saldo, queda rebutjada i la reserva
-- s'allibera.
--
-- Sisena migració de la cadena SQL del Sprint 3 (després de 20261201140000_pending_orders.sql).
--
-- L'execució la fa execute_due_orders, que pg_cron crida cada minut si l'extensió està activada (vegeu el final).
--
-- La migració es pot tornar a executar.

-- --- Obertura del mercat ---
--
-- next_market_open(tipus, instant): la primera obertura posterior a l'instant, és a dir, el primer segon de la sessió
-- següent del rellotge de mercat (20261127120000_asset_prices.sql). Amb el mercat tancat, market_seconds és l'últim
-- segon de la sessió anterior, així que la sessió següent és la de l'obertura que toca: el dilluns per a una ordre del
-- divendres a la nit o del cap de setmana, i el mateix dia per a una de les 6:00 d'un dia feiner. Sense festius. Les
-- cripto sempre cotitzen: la seva "obertura" és el mateix instant.

create or replace function public.next_market_open(p_asset_type text, p_after timestamptz)
returns timestamptz
language sql
stable
set search_path = ''
as $$
    select case
        when p_asset_type = 'cripto' then p_after
        else public.market_time((floor(public.market_seconds(p_after) / 55800.0)::bigint + 1) * 55800)
    end
$$;

revoke all on function public.next_market_open(text, timestamptz) from public, anon, authenticated;
grant execute on function public.next_market_open(text, timestamptz) to service_role;

-- --- Execució d'una compra i d'una venda ---
--
-- apply_buy i apply_sell són el nucli de l'execució: el cobrament o l'ingrés amb process_cash_movement (saldo
-- disponible, P0003) i el canvi de la posició i del preu mitjà. Les fan servir buy_asset i sell_asset amb el mercat
-- obert i execute_due_orders a l'obertura, així que la comissió i el preu mitjà es calculen en un sol lloc. No desen
-- l'ordre: cadascú la desa (buy_asset i sell_asset en creen una d'executada; execute_due_orders completa la pendent).
-- Només les crida el backend a través d'aquestes funcions (service_role).
--
-- Retornen els imports com a text dins d'un jsonb:
-- - apply_buy: cost, commission, total, balance, units i avg_price (de la posició després de la compra) i
--   previous_avg_price (null a la primera compra de l'actiu).
-- - apply_sell: amount, commission, net, balance, units (les que queden a la posició) i avg_price.

create or replace function public.apply_buy(
    p_user_id uuid,
    p_asset_id bigint,
    p_units numeric,
    p_price numeric,
    p_movement_id uuid
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
    v_cost numeric(14, 2) := p_units * p_price;
    v_commission numeric(14, 2);
    v_total numeric(14, 2);
    v_balance numeric(14, 2);
    v_units numeric(20, 8);
    v_avg_price numeric(18, 6);
    v_previous_avg_price numeric(18, 6);
begin
    v_commission := least(ceil(v_cost) / 100, 1.00);
    v_total := v_cost + v_commission;

    -- Bloqueja el compte, comprova el saldo disponible i registra el moviment de compra amb l'id que després es guarda
    -- a l'ordre.
    v_balance := public.process_cash_movement(
        p_user_id, 'compra', -v_total, p_movement_id => p_movement_id
    );

    -- Preu mitjà de la posició abans de la compra. Si és la primera compra de
    -- l'actiu no hi ha fila i queda null.
    select avg_price into v_previous_avg_price
    from public.positions
    where user_id = p_user_id and asset_id = p_asset_id;

    -- Crea la posició o hi suma les unitats. Les expressions del SET llegeixen
    -- els valors anteriors de la fila, així que el preu mitjà es calcula amb
    -- les unitats d'abans de la compra.
    insert into public.positions as p (user_id, asset_id, units, avg_price)
    values (p_user_id, p_asset_id, p_units, v_total / p_units)
    on conflict (user_id, asset_id) do update set
        avg_price = (p.units * p.avg_price + v_total) / (p.units + excluded.units),
        units = p.units + excluded.units,
        updated_at = now()
    returning p.units, p.avg_price into v_units, v_avg_price;

    return jsonb_build_object(
        'cost', v_cost::text,
        'commission', v_commission::text,
        'total', v_total::text,
        'balance', v_balance::text,
        'units', trunc(v_units)::text,
        'avg_price', v_avg_price::text,
        'previous_avg_price', v_previous_avg_price::text
    );
end;
$$;

create or replace function public.apply_sell(
    p_user_id uuid,
    p_asset_id bigint,
    p_units numeric,
    p_price numeric,
    p_movement_id uuid
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
    v_amount numeric(14, 2) := p_units * p_price;
    v_commission numeric(14, 2);
    v_net numeric(14, 2);
    v_balance numeric(14, 2);
    v_held numeric(20, 8);
    v_avg_price numeric(18, 6);
begin
    v_commission := least(ceil(v_amount) / 100, 1.00);
    v_net := v_amount - v_commission;

    -- Primer el compte, després la posició (mateix ordre que buy_asset). Qui crida ja ha comprovat les unitats lliures;
    -- aquí només es protegeix que la posició no quedi negativa.
    perform 1 from public.accounts where user_id = p_user_id for update;

    select units, avg_price into v_held, v_avg_price
    from public.positions
    where user_id = p_user_id and asset_id = p_asset_id
    for update;

    if v_held is null or v_held < p_units then
        raise exception 'Not enough units: held %, requested %', coalesce(v_held, 0), p_units
            using errcode = 'P0005';
    end if;

    -- Suma l'import net al saldo i registra el moviment de venda amb l'id que
    -- després es guarda a l'ordre.
    v_balance := public.process_cash_movement(
        p_user_id, 'venda', v_net, p_movement_id => p_movement_id
    );

    if v_held = p_units then
        delete from public.positions
        where user_id = p_user_id and asset_id = p_asset_id;
    else
        update public.positions
        set units = units - p_units, updated_at = now()
        where user_id = p_user_id and asset_id = p_asset_id;
    end if;

    return jsonb_build_object(
        'amount', v_amount::text,
        'commission', v_commission::text,
        'net', v_net::text,
        'balance', v_balance::text,
        'units', trunc(v_held - p_units)::text,
        'avg_price', v_avg_price::text
    );
end;
$$;

revoke all on function public.apply_buy(uuid, bigint, numeric, numeric, uuid) from public, anon, authenticated;
grant execute on function public.apply_buy(uuid, bigint, numeric, numeric, uuid) to service_role;
revoke all on function public.apply_sell(uuid, bigint, numeric, numeric, uuid) from public, anon, authenticated;
grant execute on function public.apply_sell(uuid, bigint, numeric, numeric, uuid) to service_role;

-- --- Compra i venda ---
--
-- Mateixes funcions que a 20261201140000_pending_orders.sql (mateixa signatura, mateixos errors i mateix resultat),
-- amb l'execució immediata a apply_buy i apply_sell. La resta (token, idempotència, preu, ordre pendent) no canvia, i
-- la documentació és allà.

create or replace function public.buy_asset(
    p_user_id uuid,
    p_asset_id bigint,
    p_units numeric,
    p_idempotency_key uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_type text;
    v_price numeric(12, 2);
    v_cost numeric(14, 2);
    v_commission numeric(14, 2);
    v_total numeric(14, 2);
    v_balance numeric(14, 2);
    v_reserved numeric(14, 2);
    v_units numeric(20, 8);
    v_avg_price numeric(18, 6);
    v_previous_avg_price numeric(18, 6);
    v_movement_id uuid := gen_random_uuid();
    v_order_id uuid;
    v_existing public.orders%rowtype;
    v_result jsonb;
begin
    if p_units is null or p_units <= 0 or p_units <> trunc(p_units) then
        raise exception 'Units must be a positive whole number'
            using errcode = '22023';
    end if;

    if auth.role() <> 'service_role' and auth.uid() is distinct from p_user_id then
        raise exception 'User cannot modify another user account'
            using errcode = '42501';
    end if;

    -- Mateix ordre de bloqueig que process_cash_movement: primer el compte, després les ordres
    select balance into v_balance
    from public.accounts
    where user_id = p_user_id
    for update;

    if not found then
        raise exception 'Account not found for user %', p_user_id
            using errcode = 'P0002';
    end if;

    if p_idempotency_key is not null then
        select * into v_existing
        from public.orders
        where user_id = p_user_id and idempotency_key = p_idempotency_key;

        if found then
            if v_existing.side <> 'compra' or v_existing.asset_id <> p_asset_id or v_existing.units <> p_units then
                raise exception 'Idempotency key already used for another order: %', p_idempotency_key
                    using errcode = 'P0006';
            end if;

            select units, avg_price into v_units, v_avg_price
            from public.positions
            where user_id = p_user_id and asset_id = p_asset_id;

            v_price := coalesce(v_existing.price, v_existing.estimated_price);
            v_cost := coalesce(v_existing.amount, p_units * v_price);
            v_commission := coalesce(v_existing.commission, least(ceil(v_cost) / 100, 1.00));
            v_total := coalesce(v_existing.total, v_existing.estimated_total);

            return jsonb_build_object(
                'order_id', v_existing.id,
                'status', v_existing.status,
                'replayed', true,
                'price', v_price::text,
                'balance', v_balance::text,
                'units', trunc(coalesce(v_units, 0))::text,
                'avg_price', v_avg_price::text,
                'cost', v_cost::text,
                'commission', v_commission::text,
                'total', v_total::text
            );
        end if;
    end if;

    -- El preu és el del motor de preus en aquest instant, mai el de la petició. now() és l'instant de la
    -- transacció: tota l'operació fa servir un sol preu (C7). Amb el mercat tancat, és el preu aturat del tancament.
    select type into v_type from public.assets where id = p_asset_id;
    v_price := public.asset_price(p_asset_id);

    if v_price is null then
        raise exception 'Asset not found: %', p_asset_id
            using errcode = 'P0004';
    end if;

    v_cost := p_units * v_price;
    v_commission := least(ceil(v_cost) / 100, 1.00);
    v_total := v_cost + v_commission;

    if not public.market_is_open(v_type) then
        select coalesce(sum(reserved_amount), 0) into v_reserved
        from public.orders
        where user_id = p_user_id and status = 'pendent';

        if v_balance - v_reserved < v_total then
            raise exception 'Insufficient balance: available %, requested %', v_balance - v_reserved, v_total
                using errcode = 'P0003';
        end if;

        insert into public.orders (
            user_id, asset_id, side, status, units, reserved_amount, estimated_price, estimated_total, idempotency_key
        )
        values (p_user_id, p_asset_id, 'compra', 'pendent', p_units, v_total, v_price, v_total, p_idempotency_key)
        returning id into v_order_id;

        select units, avg_price into v_units, v_avg_price
        from public.positions
        where user_id = p_user_id and asset_id = p_asset_id;

        return jsonb_build_object(
            'order_id', v_order_id,
            'status', 'pendent',
            'replayed', false,
            'price', v_price::text,
            'balance', v_balance::text,
            'units', trunc(coalesce(v_units, 0))::text,
            'avg_price', v_avg_price::text,
            'cost', v_cost::text,
            'commission', v_commission::text,
            'total', v_total::text
        );
    end if;

    -- Cobra la compra i suma la posició (mateixa lògica que l'execució a l'obertura, #203)
    v_result := public.apply_buy(p_user_id, p_asset_id, p_units, v_price, v_movement_id);
    v_balance := (v_result ->> 'balance')::numeric;
    v_units := (v_result ->> 'units')::numeric;
    v_avg_price := (v_result ->> 'avg_price')::numeric;
    v_previous_avg_price := (v_result ->> 'previous_avg_price')::numeric;

    -- L'ordre desa les dades del moment de la compra, amb el preu del motor en aquell instant: el detall
    -- (US6.5) no canvia encara que després el preu de l'actiu sigui un altre.
    insert into public.orders (
        user_id, asset_id, side, status, units, price, amount, commission,
        total, avg_price_at_execution, executed_at, cash_movement_id, idempotency_key
    )
    values (
        p_user_id, p_asset_id, 'compra', 'executada', p_units, v_price, v_cost,
        v_commission, v_total, v_previous_avg_price, now(), v_movement_id, p_idempotency_key
    )
    returning id into v_order_id;

    -- Els imports viatgen com a text perquè el backend els llegeixi com a
    -- Decimal exacte, sense passar per un float.
    return jsonb_build_object(
        'order_id', v_order_id,
        'status', 'executada',
        'replayed', false,
        'price', v_price::text,
        'balance', v_balance::text,
        'units', trunc(v_units)::text,
        'avg_price', v_avg_price::text,
        'cost', v_cost::text,
        'commission', v_commission::text,
        'total', v_total::text
    );
end;
$$;

revoke all on function public.buy_asset(uuid, bigint, numeric, uuid) from public, anon, authenticated;
grant execute on function public.buy_asset(uuid, bigint, numeric, uuid) to service_role;

create or replace function public.sell_asset(
    p_user_id uuid,
    p_asset_id bigint,
    p_units numeric,
    p_idempotency_key uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_type text;
    v_price numeric(12, 2);
    v_held numeric(20, 8);
    v_pending_units numeric(20, 8);
    v_free numeric(20, 8);
    v_avg_price numeric(18, 6);
    v_amount numeric(14, 2);
    v_commission numeric(14, 2);
    v_net numeric(14, 2);
    v_balance numeric(14, 2);
    v_movement_id uuid := gen_random_uuid();
    v_order_id uuid;
    v_existing public.orders%rowtype;
    v_result jsonb;
begin
    if p_units is null or p_units <= 0 or p_units <> trunc(p_units) then
        raise exception 'Units must be a positive whole number'
            using errcode = '22023';
    end if;

    if auth.role() <> 'service_role' and auth.uid() is distinct from p_user_id then
        raise exception 'User cannot modify another user account'
            using errcode = '42501';
    end if;

    -- Primer el compte, després la posició (mateix ordre que buy_asset).
    select balance into v_balance
    from public.accounts
    where user_id = p_user_id
    for update;

    select units, avg_price into v_held, v_avg_price
    from public.positions
    where user_id = p_user_id and asset_id = p_asset_id
    for update;

    select coalesce(sum(units), 0) into v_pending_units
    from public.orders
    where user_id = p_user_id and asset_id = p_asset_id and side = 'venda' and status = 'pendent';

    v_free := coalesce(v_held, 0) - v_pending_units;

    if p_idempotency_key is not null then
        select * into v_existing
        from public.orders
        where user_id = p_user_id and idempotency_key = p_idempotency_key;

        if found then
            if v_existing.side <> 'venda' or v_existing.asset_id <> p_asset_id or v_existing.units <> p_units then
                raise exception 'Idempotency key already used for another order: %', p_idempotency_key
                    using errcode = 'P0006';
            end if;

            v_price := coalesce(v_existing.price, v_existing.estimated_price);
            v_amount := coalesce(v_existing.amount, p_units * v_price);
            v_commission := coalesce(v_existing.commission, least(ceil(v_amount) / 100, 1.00));
            v_net := coalesce(v_existing.total, v_existing.estimated_total);

            return jsonb_build_object(
                'order_id', v_existing.id,
                'status', v_existing.status,
                'replayed', true,
                'price', v_price::text,
                'balance', v_balance::text,
                'units', trunc(v_free)::text,
                'avg_price', coalesce(v_avg_price, v_existing.avg_price_at_execution)::text,
                'amount', v_amount::text,
                'commission', v_commission::text,
                'net', v_net::text
            );
        end if;
    end if;

    -- El preu és el del motor de preus en aquest instant, mai el de la petició. now() és l'instant de la
    -- transacció: tota l'operació fa servir un sol preu (C7). Amb el mercat tancat, és el preu aturat del tancament.
    select type into v_type from public.assets where id = p_asset_id;
    v_price := public.asset_price(p_asset_id);

    if v_price is null then
        raise exception 'Asset not found: %', p_asset_id
            using errcode = 'P0004';
    end if;

    if v_free < p_units then
        raise exception 'Not enough units: free %, requested %', v_free, p_units
            using errcode = 'P0005';
    end if;

    v_amount := p_units * v_price;
    v_commission := least(ceil(v_amount) / 100, 1.00);
    v_net := v_amount - v_commission;

    if not public.market_is_open(v_type) then
        insert into public.orders (user_id, asset_id, side, status, units, estimated_price, estimated_total, idempotency_key)
        values (p_user_id, p_asset_id, 'venda', 'pendent', p_units, v_price, v_net, p_idempotency_key)
        returning id into v_order_id;

        return jsonb_build_object(
            'order_id', v_order_id,
            'status', 'pendent',
            'replayed', false,
            'price', v_price::text,
            'balance', v_balance::text,
            'units', trunc(v_free - p_units)::text,
            'avg_price', v_avg_price::text,
            'amount', v_amount::text,
            'commission', v_commission::text,
            'net', v_net::text
        );
    end if;

    -- Ingressa el net i resta les unitats de la posició (mateixa lògica que l'execució a l'obertura, #203)
    v_result := public.apply_sell(p_user_id, p_asset_id, p_units, v_price, v_movement_id);
    v_balance := (v_result ->> 'balance')::numeric;

    -- L'ordre desa les dades del moment de la venda, amb el preu del motor en aquell instant: el detall
    -- (US6.5) no canvia encara que després el preu de l'actiu sigui un altre.
    insert into public.orders (
        user_id, asset_id, side, status, units, price, amount, commission,
        total, avg_price_at_execution, executed_at, cash_movement_id, idempotency_key
    )
    values (
        p_user_id, p_asset_id, 'venda', 'executada', p_units, v_price, v_amount,
        v_commission, v_net, v_avg_price, now(), v_movement_id, p_idempotency_key
    )
    returning id into v_order_id;

    -- Els imports viatgen com a text perquè el backend els llegeixi com a
    -- Decimal exacte, sense passar per un float.
    return jsonb_build_object(
        'order_id', v_order_id,
        'status', 'executada',
        'replayed', false,
        'price', v_price::text,
        'balance', v_balance::text,
        'units', (v_result ->> 'units'),
        'avg_price', v_avg_price::text,
        'amount', v_amount::text,
        'commission', v_commission::text,
        'net', v_net::text
    );
end;
$$;

revoke all on function public.sell_asset(uuid, bigint, numeric, uuid) from public, anon, authenticated;
grant execute on function public.sell_asset(uuid, bigint, numeric, uuid) to service_role;

-- --- Execució a l'obertura ---
--
-- execute_due_orders(usuari): executa les ordres pendents que ja han tingut l'obertura del seu mercat
-- (next_market_open(tipus, created_at) <= now()), per ordre d'arribada: si un usuari té dues compres pendents, la
-- primera passa davant pel saldo. Sense usuari, les de tothom (és el que fa pg_cron); amb usuari, només les seves.
-- Retorna quantes n'ha processat, executades o rebutjades.
--
-- - Bloqueig: primer el compte de l'usuari, després l'ordre amb "for update skip locked". Si una altra execució ja la
--   té, o ja no és pendent, se salta.
-- - Preu: el de l'obertura, asset_price(actiu, obertura), i executed_at és l'instant de l'obertura, no el del procés.
--   El moviment d'efectiu porta l'hora real en què s'executa (fins a un minut després, amb pg_cron).
-- - Compra: primer es marca 'rebutjada', que allibera la seva reserva, i després es cobra amb apply_buy. Així
--   process_cash_movement compta "disponible + reserva d'aquesta ordre ≥ total real" sense canviar-ne la signatura.
--   Si va bé, l'ordre passa a 'executada' amb els imports reals. Si dona P0003, el bloc es desfà i l'ordre queda
--   'rebutjada' amb el motiu.
-- - Venda: les unitats ja estaven reservades, així que no hauria de fallar. Si mai donés P0005, també queda rebutjada,
--   perquè una sola ordre no bloquegi les de tothom cada minut. Qualsevol altre error es propaga: és un error real.
-- - Es conserven els estimats i la reserva, perquè el detall pugui mostrar què s'esperava.

create or replace function public.execute_due_orders(p_user_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_due record;
    v_order public.orders%rowtype;
    v_open timestamptz;
    v_price numeric(12, 2);
    v_result jsonb;
    v_movement_id uuid;
    v_processed integer := 0;
begin
    for v_due in
        select o.id, o.user_id, a.type
        from public.orders as o
        join public.assets as a on a.id = o.asset_id
        where o.status = 'pendent'
            and (p_user_id is null or o.user_id = p_user_id)
            and public.next_market_open(a.type, o.created_at) <= now()
        order by o.created_at, o.id
    loop
        perform 1 from public.accounts where user_id = v_due.user_id for update;

        select * into v_order
        from public.orders
        where id = v_due.id and status = 'pendent'
        for update skip locked;

        if not found then
            continue;
        end if;

        v_open := public.next_market_open(v_due.type, v_order.created_at);
        v_price := public.asset_price(v_order.asset_id, v_open);
        v_movement_id := gen_random_uuid();

        if v_order.side = 'compra' then
            begin
                update public.orders
                set status = 'rebutjada', rejection_reason = 'Saldo insuficient en el moment de l''execució.'
                where id = v_order.id;

                v_result := public.apply_buy(v_order.user_id, v_order.asset_id, v_order.units, v_price, v_movement_id);

                update public.orders
                set status = 'executada',
                    rejection_reason = null,
                    price = v_price,
                    amount = (v_result ->> 'cost')::numeric,
                    commission = (v_result ->> 'commission')::numeric,
                    total = (v_result ->> 'total')::numeric,
                    avg_price_at_execution = (v_result ->> 'previous_avg_price')::numeric,
                    executed_at = v_open,
                    cash_movement_id = v_movement_id
                where id = v_order.id;
            exception when sqlstate 'P0003' then
                update public.orders
                set status = 'rebutjada', rejection_reason = 'Saldo insuficient en el moment de l''execució.'
                where id = v_order.id;
            end;
        else
            begin
                v_result := public.apply_sell(v_order.user_id, v_order.asset_id, v_order.units, v_price, v_movement_id);

                update public.orders
                set status = 'executada',
                    price = v_price,
                    amount = (v_result ->> 'amount')::numeric,
                    commission = (v_result ->> 'commission')::numeric,
                    total = (v_result ->> 'net')::numeric,
                    avg_price_at_execution = (v_result ->> 'avg_price')::numeric,
                    executed_at = v_open,
                    cash_movement_id = v_movement_id
                where id = v_order.id;
            exception when sqlstate 'P0005' then
                update public.orders
                set status = 'rebutjada', rejection_reason = 'Unitats insuficients en el moment de l''execució.'
                where id = v_order.id;
            end;
        end if;

        v_processed := v_processed + 1;
    end loop;

    return v_processed;
end;
$$;

revoke all on function public.execute_due_orders(uuid) from public, anon, authenticated;
grant execute on function public.execute_due_orders(uuid) to service_role;

-- --- Programació amb pg_cron ---
--
-- Cada minut, si l'extensió pg_cron està activada (a Supabase, Database → Extensions; requereix revisió humana). Si
-- no ho està, no es programa res: és el cas del Postgres de la CI, on els tests criden execute_due_orders
-- directament. cron.schedule substitueix la tasca que ja té el mateix nom, així que la migració es pot tornar a
-- executar, també després d'activar l'extensió. La tasca s'executa sense token d'usuari: auth.role() és null i la
-- defensa de process_cash_movement no la bloqueja.

do $$
begin
    if exists (select 1 from pg_extension where extname = 'pg_cron') then
        perform cron.schedule('execute-due-orders', '* * * * *', 'select public.execute_due_orders()');
    end if;
end $$;
