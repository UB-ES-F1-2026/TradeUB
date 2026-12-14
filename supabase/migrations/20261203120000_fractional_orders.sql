-- US14.1 (#217): fraccions i ordres per import.
--
-- Les compres i les vendes admeten unitats amb fins a 8 decimals, per a tots els tipus d'actiu. A més, una ordre es
-- pot demanar per import en euros en lloc de per unitats: les unitats surten del preu del servidor.
--
-- Vuitena i última migració de la cadena SQL del Sprint 3 (després de 20261202140000_cancel_order.sql).
--
-- La migració es pot tornar a executar.

-- --- Posicions i ordres ---
--
-- - positions_units_whole (#126) desapareix. units ja era numeric(20, 8) a positions i a orders, així que les
--   columnes no canvien.
-- - requested_amount: l'import en euros que es va demanar en una ordre per import, o null si es va demanar per
--   unitats. Cal per a la idempotència: en repetir una ordre per import amb la mateixa clau, les unitats es tornarien
--   a calcular amb el preu d'aquell segon i sortirien diferents. Es compara l'import demanat, no les unitats.

alter table public.positions
    drop constraint if exists positions_units_whole;

alter table public.orders
    add column if not exists requested_amount numeric(14, 2);

alter table public.orders
    drop constraint if exists orders_requested_amount_positive,
    add constraint orders_requested_amount_positive check (requested_amount is null or requested_amount > 0);

-- --- Execució d'una compra i d'una venda ---
--
-- apply_buy i apply_sell: mateixes funcions que a 20261202120000_order_execution.sql, amb dos canvis:
-- - Les unitats es retornen amb trim_scale ("0.0125", "3") i no truncades a enter.
-- - apply_sell dona P0009 si l'import net no és positiu (una venda de menys de 0,02 €): process_cash_movement no
--   admet un moviment de 0 €, i el seu 22023 aturaria execute_due_orders per a tothom. Així l'execució a l'obertura
--   la pot rebutjar com fa amb P0005.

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

    v_balance := public.process_cash_movement(
        p_user_id, 'compra', -v_total, p_movement_id => p_movement_id
    );

    select avg_price into v_previous_avg_price
    from public.positions
    where user_id = p_user_id and asset_id = p_asset_id;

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
        'units', trim_scale(v_units)::text,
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

    if v_net <= 0 then
        raise exception 'Sale amount does not cover the commission: amount %, commission %', v_amount, v_commission
            using errcode = 'P0009';
    end if;

    perform 1 from public.accounts where user_id = p_user_id for update;

    select units, avg_price into v_held, v_avg_price
    from public.positions
    where user_id = p_user_id and asset_id = p_asset_id
    for update;

    if v_held is null or v_held < p_units then
        raise exception 'Not enough units: held %, requested %', coalesce(v_held, 0), p_units
            using errcode = 'P0005';
    end if;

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
        'units', trim_scale(v_held - p_units)::text,
        'avg_price', v_avg_price::text
    );
end;
$$;

revoke all on function public.apply_buy(uuid, bigint, numeric, numeric, uuid) from public, anon, authenticated;
grant execute on function public.apply_buy(uuid, bigint, numeric, numeric, uuid) to service_role;
revoke all on function public.apply_sell(uuid, bigint, numeric, numeric, uuid) from public, anon, authenticated;
grant execute on function public.apply_sell(uuid, bigint, numeric, numeric, uuid) to service_role;

-- --- Compra i venda per unitats o per import ---
--
-- buy_asset i sell_asset: mateixes funcions que a 20261202120000_order_execution.sql (token, idempotència, preu del
-- servidor, ordre pendent amb el mercat tancat), amb aquests canvis:
-- - Reben p_units o bé p_amount, mai tots dos (22023). Les unitats han de ser positives i tenir 8 decimals com a
--   màxim, i l'import ha de ser positiu i tenir 2 decimals com a màxim (22023).
-- - Amb un import, les unitats són trunc(import / preu, 8), amb el preu del servidor en aquell instant. Amb el
--   mercat tancat és el preu aturat, i les unitats queden fixades a l'ordre pendent: a l'obertura s'executen
--   aquestes unitats al preu d'obertura. L'import de l'ordre és round(unitats × preu, 2) i pot quedar un cèntim per
--   sota del demanat.
-- - Mínim (decisió del PO, 1/12): l'import de l'ordre ha de ser d'1 € com a mínim, en els dos modes (P0009). La
--   venda de totes les unitats lliures ("Ven-ho tot") n'està exempta, però el net ha de ser positiu: una posició que
--   valgui menys de 0,02 € no es pot vendre (P0009). El mínim es comprova en crear l'ordre, no a l'obertura.
-- - Idempotència: es compara requested_amount amb p_amount i, en una ordre per unitats, també les unitats.
-- - Retornen order_units, les unitats de l'ordre (en una ordre per import, el frontend no les coneix). units
--   continua sent el de la posició (la compra) o el de les unitats lliures que queden (la venda). Totes dues amb
--   trim_scale.
--
-- p_amount va al final perquè les crides amb arguments posicionals d'abans continuïn funcionant. Postgres tracta una
-- signatura diferent com una funció nova: s'esborra la de quatre paràmetres perquè PostgREST no trobi dues
-- funcions per a la mateixa crida, i es tornen a donar els permisos.

drop function if exists public.buy_asset(uuid, bigint, numeric, uuid);

create or replace function public.buy_asset(
    p_user_id uuid,
    p_asset_id bigint,
    p_units numeric,
    p_idempotency_key uuid default null,
    p_amount numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_type text;
    v_price numeric(12, 2);
    v_order_units numeric(20, 8);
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
    if (p_units is null) = (p_amount is null) then
        raise exception 'Either units or an amount is required, not both'
            using errcode = '22023';
    end if;

    if p_units is not null and (p_units <= 0 or p_units <> trunc(p_units, 8)) then
        raise exception 'Units must be positive with at most 8 decimals'
            using errcode = '22023';
    end if;

    if p_amount is not null and (p_amount <= 0 or p_amount <> trunc(p_amount, 2)) then
        raise exception 'Amount must be positive with at most 2 decimals'
            using errcode = '22023';
    end if;

    if auth.role() <> 'service_role' and auth.uid() is distinct from p_user_id then
        raise exception 'User cannot modify another user account'
            using errcode = '42501';
    end if;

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
            if v_existing.side <> 'compra' or v_existing.asset_id <> p_asset_id
                or v_existing.requested_amount is distinct from p_amount
                or (p_units is not null and v_existing.units <> p_units)
            then
                raise exception 'Idempotency key already used for another order: %', p_idempotency_key
                    using errcode = 'P0006';
            end if;

            select units, avg_price into v_units, v_avg_price
            from public.positions
            where user_id = p_user_id and asset_id = p_asset_id;

            v_price := coalesce(v_existing.price, v_existing.estimated_price);
            v_cost := coalesce(v_existing.amount, v_existing.units * v_price);
            v_commission := coalesce(v_existing.commission, least(ceil(v_cost) / 100, 1.00));
            v_total := coalesce(v_existing.total, v_existing.estimated_total);

            return jsonb_build_object(
                'order_id', v_existing.id,
                'status', v_existing.status,
                'replayed', true,
                'price', v_price::text,
                'order_units', trim_scale(v_existing.units)::text,
                'balance', v_balance::text,
                'units', trim_scale(coalesce(v_units, 0))::text,
                'avg_price', v_avg_price::text,
                'cost', v_cost::text,
                'commission', v_commission::text,
                'total', v_total::text
            );
        end if;
    end if;

    select type into v_type from public.assets where id = p_asset_id;
    v_price := public.asset_price(p_asset_id);

    if v_price is null then
        raise exception 'Asset not found: %', p_asset_id
            using errcode = 'P0004';
    end if;

    v_order_units := coalesce(p_units, trunc(p_amount / v_price, 8));
    v_cost := v_order_units * v_price;

    if v_cost < 1 then
        raise exception 'Order amount below the minimum: %', v_cost
            using errcode = 'P0009';
    end if;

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
            user_id, asset_id, side, status, units, requested_amount, reserved_amount, estimated_price,
            estimated_total, idempotency_key
        )
        values (
            p_user_id, p_asset_id, 'compra', 'pendent', v_order_units, p_amount, v_total, v_price,
            v_total, p_idempotency_key
        )
        returning id into v_order_id;

        select units, avg_price into v_units, v_avg_price
        from public.positions
        where user_id = p_user_id and asset_id = p_asset_id;

        return jsonb_build_object(
            'order_id', v_order_id,
            'status', 'pendent',
            'replayed', false,
            'price', v_price::text,
            'order_units', trim_scale(v_order_units)::text,
            'balance', v_balance::text,
            'units', trim_scale(coalesce(v_units, 0))::text,
            'avg_price', v_avg_price::text,
            'cost', v_cost::text,
            'commission', v_commission::text,
            'total', v_total::text
        );
    end if;

    v_result := public.apply_buy(p_user_id, p_asset_id, v_order_units, v_price, v_movement_id);
    v_balance := (v_result ->> 'balance')::numeric;
    v_avg_price := (v_result ->> 'avg_price')::numeric;
    v_previous_avg_price := (v_result ->> 'previous_avg_price')::numeric;

    insert into public.orders (
        user_id, asset_id, side, status, units, requested_amount, price, amount, commission,
        total, avg_price_at_execution, executed_at, cash_movement_id, idempotency_key
    )
    values (
        p_user_id, p_asset_id, 'compra', 'executada', v_order_units, p_amount, v_price, v_cost,
        v_commission, v_total, v_previous_avg_price, now(), v_movement_id, p_idempotency_key
    )
    returning id into v_order_id;

    return jsonb_build_object(
        'order_id', v_order_id,
        'status', 'executada',
        'replayed', false,
        'price', v_price::text,
        'order_units', trim_scale(v_order_units)::text,
        'balance', v_balance::text,
        'units', (v_result ->> 'units'),
        'avg_price', v_avg_price::text,
        'cost', v_cost::text,
        'commission', v_commission::text,
        'total', v_total::text
    );
end;
$$;

revoke all on function public.buy_asset(uuid, bigint, numeric, uuid, numeric) from public, anon, authenticated;
grant execute on function public.buy_asset(uuid, bigint, numeric, uuid, numeric) to service_role;

drop function if exists public.sell_asset(uuid, bigint, numeric, uuid);

create or replace function public.sell_asset(
    p_user_id uuid,
    p_asset_id bigint,
    p_units numeric,
    p_idempotency_key uuid default null,
    p_amount numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_type text;
    v_price numeric(12, 2);
    v_order_units numeric(20, 8);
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
    if (p_units is null) = (p_amount is null) then
        raise exception 'Either units or an amount is required, not both'
            using errcode = '22023';
    end if;

    if p_units is not null and (p_units <= 0 or p_units <> trunc(p_units, 8)) then
        raise exception 'Units must be positive with at most 8 decimals'
            using errcode = '22023';
    end if;

    if p_amount is not null and (p_amount <= 0 or p_amount <> trunc(p_amount, 2)) then
        raise exception 'Amount must be positive with at most 2 decimals'
            using errcode = '22023';
    end if;

    if auth.role() <> 'service_role' and auth.uid() is distinct from p_user_id then
        raise exception 'User cannot modify another user account'
            using errcode = '42501';
    end if;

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
            if v_existing.side <> 'venda' or v_existing.asset_id <> p_asset_id
                or v_existing.requested_amount is distinct from p_amount
                or (p_units is not null and v_existing.units <> p_units)
            then
                raise exception 'Idempotency key already used for another order: %', p_idempotency_key
                    using errcode = 'P0006';
            end if;

            v_price := coalesce(v_existing.price, v_existing.estimated_price);
            v_amount := coalesce(v_existing.amount, v_existing.units * v_price);
            v_commission := coalesce(v_existing.commission, least(ceil(v_amount) / 100, 1.00));
            v_net := coalesce(v_existing.total, v_existing.estimated_total);

            return jsonb_build_object(
                'order_id', v_existing.id,
                'status', v_existing.status,
                'replayed', true,
                'price', v_price::text,
                'order_units', trim_scale(v_existing.units)::text,
                'balance', v_balance::text,
                'units', trim_scale(v_free)::text,
                'avg_price', coalesce(v_avg_price, v_existing.avg_price_at_execution)::text,
                'amount', v_amount::text,
                'commission', v_commission::text,
                'net', v_net::text
            );
        end if;
    end if;

    select type into v_type from public.assets where id = p_asset_id;
    v_price := public.asset_price(p_asset_id);

    if v_price is null then
        raise exception 'Asset not found: %', p_asset_id
            using errcode = 'P0004';
    end if;

    v_order_units := coalesce(p_units, trunc(p_amount / v_price, 8));

    if v_free < v_order_units then
        raise exception 'Not enough units: free %, requested %', v_free, v_order_units
            using errcode = 'P0005';
    end if;

    v_amount := v_order_units * v_price;
    v_commission := least(ceil(v_amount) / 100, 1.00);
    v_net := v_amount - v_commission;

    -- "Ven-ho tot" (totes les unitats lliures) no té mínim, però el net ha de ser positiu
    if v_net <= 0 or (v_amount < 1 and v_order_units < v_free) then
        raise exception 'Order amount below the minimum: %', v_amount
            using errcode = 'P0009';
    end if;

    if not public.market_is_open(v_type) then
        insert into public.orders (
            user_id, asset_id, side, status, units, requested_amount, estimated_price, estimated_total,
            idempotency_key
        )
        values (p_user_id, p_asset_id, 'venda', 'pendent', v_order_units, p_amount, v_price, v_net, p_idempotency_key)
        returning id into v_order_id;

        return jsonb_build_object(
            'order_id', v_order_id,
            'status', 'pendent',
            'replayed', false,
            'price', v_price::text,
            'order_units', trim_scale(v_order_units)::text,
            'balance', v_balance::text,
            'units', trim_scale(v_free - v_order_units)::text,
            'avg_price', v_avg_price::text,
            'amount', v_amount::text,
            'commission', v_commission::text,
            'net', v_net::text
        );
    end if;

    v_result := public.apply_sell(p_user_id, p_asset_id, v_order_units, v_price, v_movement_id);
    v_balance := (v_result ->> 'balance')::numeric;

    insert into public.orders (
        user_id, asset_id, side, status, units, requested_amount, price, amount, commission,
        total, avg_price_at_execution, executed_at, cash_movement_id, idempotency_key
    )
    values (
        p_user_id, p_asset_id, 'venda', 'executada', v_order_units, p_amount, v_price, v_amount,
        v_commission, v_net, v_avg_price, now(), v_movement_id, p_idempotency_key
    )
    returning id into v_order_id;

    return jsonb_build_object(
        'order_id', v_order_id,
        'status', 'executada',
        'replayed', false,
        'price', v_price::text,
        'order_units', trim_scale(v_order_units)::text,
        'balance', v_balance::text,
        'units', (v_result ->> 'units'),
        'avg_price', v_avg_price::text,
        'amount', v_amount::text,
        'commission', v_commission::text,
        'net', v_net::text
    );
end;
$$;

revoke all on function public.sell_asset(uuid, bigint, numeric, uuid, numeric) from public, anon, authenticated;
grant execute on function public.sell_asset(uuid, bigint, numeric, uuid, numeric) to service_role;

-- --- Execució a l'obertura ---
--
-- execute_due_orders: mateixa funció que a 20261202120000_order_execution.sql. L'única diferència és que una venda
-- que a l'obertura ja no cobreix la comissió (P0009 d'apply_sell, si el preu ha baixat) queda rebutjada en lloc
-- d'aturar l'execució de tothom. El mínim d'1 € no es torna a comprovar: l'ordre ja es va acceptar.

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
            exception
                when sqlstate 'P0005' then
                    update public.orders
                    set status = 'rebutjada', rejection_reason = 'Unitats insuficients en el moment de l''execució.'
                    where id = v_order.id;
                when sqlstate 'P0009' then
                    update public.orders
                    set status = 'rebutjada',
                        rejection_reason = 'L''import de la venda no cobria la comissió en el moment de l''execució.'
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
