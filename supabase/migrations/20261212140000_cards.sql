-- US20.1 (#300): targeta simulada amb arrodoniment.
--
-- L'usuari activa una targeta simulada i tria un actiu. Cada pagament es descompta del saldo i la diferència fins a
-- l'euro següent s'acumula. Quan l'acumulat arriba a 1 €, s'inverteix en l'actiu triat. Tot és simulat: no hi ha número
-- de targeta, caducitat ni CVV enlloc.
--
-- Depèn de 20261203120000_fractional_orders.sql (compra per import).
--
-- La migració es pot tornar a executar.

-- --- Targeta ---
--
-- Una targeta per usuari: la fila existeix si la targeta és activa.
-- - asset_id: l'actiu on s'inverteixen els arrodoniments. Es pot canviar i l'acumulat es manté.
-- - round_up_pending: els arrodoniments que encara no s'han invertit. Són un comptador, no diners apartats: continuen
--   al saldo fins que es fa la compra.

create table if not exists public.cards (
    user_id uuid primary key references auth.users (id) on delete cascade,
    asset_id bigint not null references public.assets (id),
    round_up_pending numeric(14, 2) not null default 0,
    created_at timestamptz not null default now(),
    constraint cards_round_up_pending_not_negative check (round_up_pending >= 0)
);

-- --- Pagaments ---
--
-- Un pagament desa el comerç i l'arrodoniment, que no caben a cash_movements, i la clau d'idempotència.
-- - cash_movement_id: el moviment de tipus 'targeta' del pagament.
-- - order_id: la compra que ha provocat el pagament, o null si l'acumulat no arribava a 1 €.

create table if not exists public.card_payments (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    merchant text not null,
    amount numeric(14, 2) not null,
    round_up numeric(14, 2) not null,
    cash_movement_id uuid not null unique references public.cash_movements (id),
    order_id uuid unique references public.orders (id),
    idempotency_key uuid not null,
    created_at timestamptz not null default now(),
    constraint card_payments_merchant_not_empty check (trim(merchant) <> ''),
    constraint card_payments_amount_positive check (amount > 0),
    constraint card_payments_round_up_range check (round_up >= 0 and round_up < 1),
    constraint card_payments_idempotency_key_unique unique (user_id, idempotency_key)
);

-- RLS: cada usuari només llegeix la seva targeta i els seus pagaments. Com a orders, no hi ha polítiques
-- d'escriptura i es revoquen els permisos per defecte: només hi escriu el backend.
alter table public.cards enable row level security;
alter table public.card_payments enable row level security;

revoke insert, update, delete on public.cards from anon, authenticated;
revoke insert, update, delete on public.card_payments from anon, authenticated;

drop policy if exists "Users can read their own card" on public.cards;
create policy "Users can read their own card"
    on public.cards for select
    to authenticated
    using ((select auth.uid()) = user_id);

drop policy if exists "Users can read their own card payments" on public.card_payments;
create policy "Users can read their own card payments"
    on public.card_payments for select
    to authenticated
    using ((select auth.uid()) = user_id);

-- --- Tipus de moviment 'targeta' ---
--
-- process_cash_movement: mateixa funció que a 20261201140000_pending_orders.sql, però admet 'targeta', amb import
-- negatiu. La signatura no canvia i conserva els permisos.

alter table public.cash_movements
    drop constraint if exists cash_movements_type_check,
    add constraint cash_movements_type_check check (
        type in ('ingres', 'retirada', 'compra', 'venda', 'targeta')
    );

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
    -- ingressos/vendes sumen (+), retirades/compres/pagaments amb targeta resten (-).
    if v_type in ('ingres', 'venda') and p_amount <= 0 then
        raise exception 'This movement type requires a positive amount'
            using errcode = '22023';
    elsif v_type in ('retirada', 'compra', 'targeta') and p_amount >= 0 then
        raise exception 'This movement type requires a negative amount'
            using errcode = '22023';
    elsif v_type not in ('ingres', 'retirada', 'compra', 'venda', 'targeta') then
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

-- --- Pagament amb targeta ---
--
-- pay_with_card(usuari, comerç, import, clau): tot en una sola transacció.
-- 1. Descompta el pagament del saldo disponible. Si no arriba, P0003 i no es desa res.
-- 2. Suma l'arrodoniment, ceil(import) - import, a l'acumulat. Un import sense cèntims no arrodoneix res.
-- 3. Si l'acumulat arriba a 1 €, l'inverteix sencer amb buy_asset, per import, i el resta de l'acumulat. Com qualsevol
--    compra, la comissió s'hi afegeix i, amb el mercat tancat, l'ordre queda pendent.
--
-- - Si el saldo paga la compra del comerç però no la inversió, el pagament es fa igualment i l'acumulat es conserva: la
--   inversió es torna a provar al pagament següent.
-- - Idempotència: primer es bloqueja el compte, així dues peticions amb la mateixa clau queden en cua. Amb una clau ja
--   feta servir pel mateix comerç i import, es torna aquell pagament sense cobrar res ("replayed": true). Si és d'un
--   altre pagament, P0006.
-- - Errors: 22023 si l'import no és positiu o té més de 2 decimals, 42501 amb el token d'un altre usuari, P0002 sense
--   compte, P0003 sense saldo, P0006 amb la clau repetida i P0010 si l'usuari no té la targeta activada.
-- - Retorna el pagament, l'acumulat i el saldo d'ara, i investment: la compra que ha provocat, o null.

create or replace function public.pay_with_card(
    p_user_id uuid,
    p_merchant text,
    p_amount numeric,
    p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_payment public.card_payments%rowtype;
    v_replayed boolean;
    v_asset_id bigint;
    v_pending numeric(14, 2);
    v_round_up numeric(14, 2);
    v_balance numeric(14, 2);
    v_movement_id uuid := gen_random_uuid();
    v_order_id uuid;
    v_investment jsonb;
begin
    if p_amount is null or p_amount <= 0 or p_amount <> trunc(p_amount, 2) then
        raise exception 'Amount must be positive with at most 2 decimals'
            using errcode = '22023';
    end if;

    if auth.role() <> 'service_role' and auth.uid() is distinct from p_user_id then
        raise exception 'User cannot modify another user account'
            using errcode = '42501';
    end if;

    perform 1 from public.accounts where user_id = p_user_id for update;

    if not found then
        raise exception 'Account not found for user %', p_user_id
            using errcode = 'P0002';
    end if;

    select * into v_payment
    from public.card_payments
    where user_id = p_user_id and idempotency_key = p_idempotency_key;
    v_replayed := found;

    if v_replayed then
        if v_payment.merchant <> p_merchant or v_payment.amount <> p_amount then
            raise exception 'Idempotency key already used for another payment: %', p_idempotency_key
                using errcode = 'P0006';
        end if;
    else
        v_round_up := ceil(p_amount) - p_amount;

        update public.cards
        set round_up_pending = round_up_pending + v_round_up
        where user_id = p_user_id
        returning asset_id, round_up_pending into v_asset_id, v_pending;

        if not found then
            raise exception 'Card not active for user %', p_user_id
                using errcode = 'P0010';
        end if;

        perform public.process_cash_movement(
            p_user_id, 'targeta', -p_amount, p_movement_id => v_movement_id
        );

        if v_pending >= 1 then
            begin
                v_order_id := (
                    public.buy_asset(p_user_id, v_asset_id, null, null, v_pending) ->> 'order_id'
                )::uuid;

                update public.cards
                set round_up_pending = round_up_pending - v_pending
                where user_id = p_user_id;
            exception when sqlstate 'P0003' then
                -- No hi ha saldo per a la inversió: el pagament es manté i l'acumulat també
                v_order_id := null;
            end;
        end if;

        insert into public.card_payments (
            user_id, merchant, amount, round_up, cash_movement_id, order_id, idempotency_key
        )
        values (
            p_user_id, p_merchant, p_amount, v_round_up, v_movement_id, v_order_id, p_idempotency_key
        )
        returning * into v_payment;
    end if;

    select balance into v_balance from public.accounts where user_id = p_user_id;
    select round_up_pending into v_pending from public.cards where user_id = p_user_id;

    select jsonb_build_object('order_id', id, 'status', status, 'amount', requested_amount::text)
    into v_investment
    from public.orders
    where id = v_payment.order_id;

    return jsonb_build_object(
        'payment_id', v_payment.id,
        'replayed', v_replayed,
        'merchant', v_payment.merchant,
        'amount', v_payment.amount::text,
        'round_up', v_payment.round_up::text,
        'round_up_pending', v_pending::text,
        'balance', v_balance::text,
        'investment', v_investment
    );
end;
$$;

revoke all on function public.pay_with_card(uuid, text, numeric, uuid) from public, anon, authenticated;
grant execute on function public.pay_with_card(uuid, text, numeric, uuid) to service_role;
