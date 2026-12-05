-- US6.6 (#202): ordres amb el mercat tancat.
--
-- Amb el mercat tancat, una compra o una venda no s'executa: queda com a ordre 'pendent' i s'executa a l'obertura
-- (#203). Si a l'obertura no hi ha prou saldo, l'ordre queda 'rebutjada'. Mentre és pendent, una compra reserva el
-- total estimat del saldo i una venda reserva les unitats.
--
-- Quarta migració de la cadena SQL del Sprint 3 (després de 20261201120000_crypto_assets.sql).
--
-- La migració es pot tornar a executar.

-- --- Estats i columnes de les ordres ---
--
-- - status: 'executada', 'pendent' o 'rebutjada'. US6.7 hi afegeix 'cancel·lada'.
-- - price, amount, commission i total: només es coneixen en executar l'ordre, així que una ordre pendent o
--   rebutjada els té a null.
-- - reserved_amount: a la compra pendent, el total estimat que es reserva del saldo (preu aturat més la comissió).
--   El saldo disponible és el saldo menys la suma de les reserves de les ordres pendents. A la venda és null: el que
--   es reserva són les unitats. Quan l'ordre deixa de ser pendent, la reserva ja no compta, però el valor es manté
--   perquè l'historial pugui mostrar el total estimat.
-- - estimated_price i estimated_total: el preu aturat i el total estimat (a la compra, el cost més la comissió; a la
--   venda, l'import net) del moment de crear l'ordre pendent. Els mostren l'historial i el detall ("Preu estimat",
--   "Total estimat") sense haver de calcular preus, que només pot fer service_role. A la compra, estimated_total és
--   igual que reserved_amount, però un és el que es reserva i l'altre el que es mostra.
-- - idempotency_key: la clau de la capçalera Idempotency-Key de POST /orders/buy i /sell. Única per usuari: si arriba
--   una petició amb una clau ja feta servir, es retorna la mateixa ordre. Les ordres anteriors no en tenen (null no és
--   igual a cap altre valor, així que no xoquen).

alter table public.orders
    alter column price drop not null,
    alter column amount drop not null,
    alter column commission drop not null,
    alter column total drop not null,
    add column if not exists reserved_amount numeric(14, 2),
    add column if not exists estimated_price numeric(18, 6),
    add column if not exists estimated_total numeric(14, 2),
    add column if not exists idempotency_key uuid;

-- add constraint no admet "if not exists": s'esborra abans perquè la migració es pugui tornar a executar.
-- Totes les ordres que ja existeixen són executades i compleixen els checks nous.
alter table public.orders
    drop constraint if exists orders_status_check,
    add constraint orders_status_check check (status in ('executada', 'pendent', 'rebutjada')),
    drop constraint if exists orders_idempotency_key_unique,
    add constraint orders_idempotency_key_unique unique (user_id, idempotency_key),
    -- Una ordre executada té el preu, els imports, la data d'execució i el seu moviment, i cap motiu de rebuig
    drop constraint if exists orders_executed_check,
    add constraint orders_executed_check check (
        status <> 'executada'
        or (
            price is not null and amount is not null and commission is not null and total is not null
            and executed_at is not null and cash_movement_id is not null and rejection_reason is null
        )
    ),
    -- Una ordre pendent encara no té preu, imports, data d'execució ni moviment. La compra té la seva reserva i la
    -- venda no en té. "is not null" és necessari: amb la reserva a null, "reserved_amount > 0" dona null, i un check
    -- que dona null s'accepta
    drop constraint if exists orders_pending_check,
    add constraint orders_pending_check check (
        status <> 'pendent'
        or (
            price is null and amount is null and commission is null and total is null
            and executed_at is null and cash_movement_id is null and rejection_reason is null
            and estimated_price is not null and estimated_total is not null
            and (
                (side = 'compra' and reserved_amount is not null and reserved_amount > 0)
                or (side = 'venda' and reserved_amount is null)
            )
        )
    ),
    -- Una ordre rebutjada no s'ha executat: té el motiu i cap moviment
    drop constraint if exists orders_rejected_check,
    add constraint orders_rejected_check check (
        status <> 'rebutjada'
        or (rejection_reason is not null and executed_at is null and cash_movement_id is null)
    );

-- El saldo disponible i les unitats lliures sumen les ordres pendents de l'usuari, i l'execució a l'obertura (#203)
-- les recorre per ordre d'arribada: només cal indexar les pendents.
create index if not exists orders_user_pending_idx
    on public.orders (user_id, created_at)
    where status = 'pendent';

-- --- Saldo disponible ---
--
-- process_cash_movement: mateixa funció que a 20261125120000_orders_create.sql, però el que no pot quedar per sota
-- de zero és el saldo disponible (el saldo menys les reserves de les compres pendents), no el saldo. Com que és
-- l'única funció que mou diners, així ho respecten les retirades, les compres amb el mercat obert i l'execució de les
-- ordres pendents a l'obertura (#203): en executar-se, l'ordre deixa de ser pendent i la seva reserva ja no compta,
-- així que la comprovació és "disponible + reserva de l'ordre ≥ total real". Els ingressos i les vendes sumen i no
-- es comproven. La signatura no canvia i conserva els permisos.

create or replace function public.process_cash_movement(
    p_user_id uuid,
    p_type text,
    p_amount numeric,
    p_iban_masked text default null,
    p_movement_id uuid default null
)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
    v_current_balance numeric(14, 2);
    v_reserved numeric(14, 2);
    v_new_balance numeric(14, 2);
    v_type text := lower(trim(p_type));
begin
    -- Defensa addicional: impedeix que un usuari operi sobre el compte d'un altre
    -- si la funció fos invocada fora del context de service_role.
    if auth.role() <> 'service_role' and auth.uid() is distinct from p_user_id then
        raise exception 'User cannot modify another user account'
            using errcode = '42501';
    end if;

    -- Un moviment sense import no té sentit comptable.
    if p_amount = 0 then
        raise exception 'Amount cannot be zero'
            using errcode = '22023';
    end if;

    -- Validació estricta entre el tipus d'operació i el signe de l'import:
    -- ingressos/vendes sumen (+), retirades/compres resten (-).
    if v_type in ('ingres', 'venda') and p_amount <= 0 then
        raise exception 'This movement type requires a positive amount'
            using errcode = '22023';
    elsif v_type in ('retirada', 'compra') and p_amount >= 0 then
        raise exception 'This movement type requires a negative amount'
            using errcode = '22023';
    elsif v_type not in ('ingres', 'retirada', 'compra', 'venda') then
        raise exception 'Unsupported movement type: %', p_type
            using errcode = '22023';
    end if;

    -- Una retirada sempre va a un IBAN: sense, no es pot registrar.
    if v_type = 'retirada' and p_iban_masked is null then
        raise exception 'A withdrawal requires the masked IBAN'
            using errcode = '22023';
    end if;

    -- Bloqueig exclusiu de la fila de l'usuari (FOR UPDATE) fins que acabi la
    -- transacció. Dues peticions seguides s'executaran en cua sense trepitjar-se.
    -- Les reserves es llegeixen després del bloqueig: buy_asset també bloqueja
    -- el compte abans de crear una ordre pendent, així que no en pot aparèixer
    -- cap de nova mentre es fa la comprovació.
    select balance into v_current_balance
    from public.accounts
    where user_id = p_user_id
    for update;

    if not found then
        raise exception 'Account not found for user %', p_user_id
            using errcode = 'P0002';
    end if;

    select coalesce(sum(reserved_amount), 0) into v_reserved
    from public.orders
    where user_id = p_user_id and status = 'pendent';

    -- Una sortida de diners no pot deixar el saldo disponible en descobert.
    v_new_balance := v_current_balance + p_amount;
    if p_amount < 0 and v_new_balance - v_reserved < 0 then
        raise exception 'Insufficient balance: available %, requested %',
            v_current_balance - v_reserved, abs(p_amount)
            using errcode = 'P0003';
    end if;

    -- Actualització atòmica del saldo i registre del moviment en la mateixa transacció.
    update public.accounts
    set balance = v_new_balance, updated_at = now()
    where user_id = p_user_id;

    -- Sense p_movement_id, l'id es genera com fins ara.
    insert into public.cash_movements (id, user_id, type, amount, balance_after, iban_masked)
    values (
        coalesce(p_movement_id, gen_random_uuid()),
        p_user_id, v_type, p_amount, v_new_balance, p_iban_masked
    );

    return v_new_balance;
end;
$$;

-- --- Compra ---
--
-- buy_asset: amb el mercat obert, fa el mateix que a 20261127120000_asset_prices.sql. Amb el mercat tancat, no
-- executa res: desa una ordre 'pendent' amb la reserva del total estimat (preu aturat més la comissió), que ha de
-- cabre al saldo disponible (si no, P0003). No hi ha moviment ni canvia la posició. Les cripto sempre cotitzen
-- (market_is_open), així que mai queden pendents.
--
-- - La defensa del token d'un altre usuari (42501) era només a process_cash_movement. Una compra pendent no la crida,
--   així que es comprova aquí, al principi.
-- - Idempotència: p_idempotency_key és la clau de la capçalera Idempotency-Key. Primer es bloqueja el compte, també
--   amb el mercat obert, perquè dues peticions amb la mateixa clau quedin en cua i la segona vegi l'ordre de la
--   primera. Si la clau ja té una ordre del mateix actiu, tipus i unitats, es torna aquella ordre sense executar ni
--   reservar res ("replayed": true). Si és d'una altra operació, P0006. Sense clau (null), com fins ara: el backend
--   desplegat i orders.test.sql no la passen.
-- - Retorna status ('executada' o 'pendent'). En una pendent, price, cost, commission i total són els estimats,
--   balance és el saldo (no canvia), i units i avg_price són els de la posició actual (0 i null si encara no n'hi ha).
--   En una repetició, els imports són els desats a l'ordre (en una pendent, els estimats) i balance, units i
--   avg_price són els d'ara.
--
-- Postgres tracta una signatura diferent com una funció nova: s'esborra la de tres paràmetres perquè una crida amb
-- tres no sigui ambigua, i es tornen a donar els permisos.

drop function if exists public.buy_asset(uuid, bigint, numeric);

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

    -- Comprova el saldo disponible i registra el moviment de compra amb l'id que després es guarda a l'ordre.
    v_balance := public.process_cash_movement(
        p_user_id, 'compra', -v_total, p_movement_id => v_movement_id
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

-- --- Venda ---
--
-- sell_asset: només es poden vendre les unitats lliures, les de la posició menys les de les vendes pendents d'aquell
-- actiu (si no, P0005). Això també val amb el mercat obert: entre l'obertura i l'execució de les pendents (#203),
-- una venda immediata no pot fer servir unitats ja compromeses. Amb el mercat obert fa el mateix que a
-- 20261127120000_asset_prices.sql. Amb el mercat tancat, desa una ordre 'pendent' sense reserva de diners (el que
-- es reserva són les unitats), sense moviment i sense tocar la posició.
--
-- - Com a buy_asset, la defensa del token d'un altre usuari (42501) es comprova aquí, i la idempotència funciona
--   igual: el compte es bloqueja primer, una clau repetida torna la mateixa ordre i una clau d'una altra operació
--   dona P0006.
-- - Retorna status. En una pendent, price, amount, commission i net són els estimats, balance és el saldo (no canvia)
--   i units són les unitats lliures que queden. En una repetició, els imports són els desats a l'ordre (en una
--   pendent, els estimats) i balance, units (les lliures) i avg_price són els d'ara.
--
-- Com a buy_asset, s'esborra la signatura de tres paràmetres i es tornen a donar els permisos.

drop function if exists public.sell_asset(uuid, bigint, numeric);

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

    -- Suma l'import net al saldo i registra el moviment de venda amb l'id que
    -- després es guarda a l'ordre.
    v_balance := public.process_cash_movement(
        p_user_id, 'venda', v_net, p_movement_id => v_movement_id
    );

    if v_held = p_units then
        delete from public.positions
        where user_id = p_user_id and asset_id = p_asset_id;
    else
        update public.positions
        set units = units - p_units, updated_at = now()
        where user_id = p_user_id and asset_id = p_asset_id;
    end if;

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
        'units', trunc(v_held - p_units)::text,
        'avg_price', v_avg_price::text,
        'amount', v_amount::text,
        'commission', v_commission::text,
        'net', v_net::text
    );
end;
$$;

revoke all on function public.sell_asset(uuid, bigint, numeric, uuid) from public, anon, authenticated;
grant execute on function public.sell_asset(uuid, bigint, numeric, uuid) to service_role;

-- --- Historial ---
--
-- account_history: l'historial de US3.5 i US6.5 amb les ordres que encara no tenen moviment (US6.6). La llegeix
-- GET /api/v1/account/movements amb el client de l'usuari: amb security_invoker s'hi apliquen el RLS de
-- cash_movements, orders i assets, així que cada usuari només hi veu el seu.
--
-- - Moviments: tots els de cash_movements, amb la seva ordre si en tenen. status és 'executada': un moviment ja
--   s'ha fet, també els ingressos, les retirades i les compres i vendes d'abans de US6.5.
-- - Ordres sense moviment (pendents i rebutjades): id i order_id són l'id de l'ordre, type és el tipus de l'ordre,
--   amount és el total estimat amb el signe d'un moviment (negatiu a la compra) i balance_after és null.
-- - is_pending: perquè l'historial posi les pendents primer.

create or replace view public.account_history
with (security_invoker = true)
as
select
    m.id,
    m.user_id,
    m.created_at,
    m.type,
    m.amount,
    m.balance_after,
    m.iban_masked,
    o.id as order_id,
    'executada'::text as status,
    o.units,
    a.ticker,
    false as is_pending
from public.cash_movements as m
left join public.orders as o on o.cash_movement_id = m.id
left join public.assets as a on a.id = o.asset_id
union all
select
    o.id,
    o.user_id,
    o.created_at,
    o.side,
    case when o.side = 'compra' then -o.estimated_total else o.estimated_total end,
    null::numeric,
    null::text,
    o.id,
    o.status,
    o.units,
    a.ticker,
    o.status = 'pendent'
from public.orders as o
join public.assets as a on a.id = o.asset_id
where o.cash_movement_id is null;

revoke all on public.account_history from public, anon;
grant select on public.account_history to authenticated, service_role;
