-- US6.7 (#210): cancel·lar una ordre pendent.
--
-- L'usuari pot cancel·lar una compra o una venda que encara és pendent (US6.6). La reserva s'allibera sola: el saldo
-- disponible i les unitats lliures només compten les ordres 'pendent' (20261201140000_pending_orders.sql).
--
-- Setena migració de la cadena SQL del Sprint 3 (després de 20261202120000_order_execution.sql).
--
-- La migració es pot tornar a executar.

-- --- Estat 'cancellada' ---
--
-- Sense punt volat, com la resta de valors de la base de dades ('ingres', 'rebutjada'): el text visible el posa el
-- frontend. Una ordre cancel·lada no s'ha executat: no té execució, moviment ni motiu de rebuig. Conserva els estimats
-- i la reserva, perquè l'historial i el detall puguin mostrar què es va demanar.

alter table public.orders
    drop constraint if exists orders_status_check,
    add constraint orders_status_check check (status in ('executada', 'pendent', 'rebutjada', 'cancellada')),
    drop constraint if exists orders_cancelled_check,
    add constraint orders_cancelled_check check (
        status <> 'cancellada'
        or (executed_at is null and cash_movement_id is null and rejection_reason is null)
    );

-- --- Cancel·lació ---
--
-- cancel_order(usuari, ordre): passa l'ordre a 'cancellada' si és de l'usuari i és pendent.
-- - Com buy_asset i sell_asset, la defensa del token d'un altre usuari (42501) es comprova aquí.
-- - Bloqueig: primer el compte, després l'ordre, com execute_due_orders. Així una cancel·lació i l'execució a
--   l'obertura de la mateixa ordre queden en cua: si l'execució arriba abans, l'ordre ja no és pendent i la
--   cancel·lació dona P0008.
-- - Errors: P0007 si l'ordre no existeix o és d'un altre usuari (no es distingeix, perquè no se'n pugui deduir que
--   existeix), i P0008 si ja no és pendent (executada, rebutjada o cancel·lada).
-- - Retorna {"order_id", "status"}.

create or replace function public.cancel_order(p_user_id uuid, p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_status text;
begin
    if auth.role() <> 'service_role' and auth.uid() is distinct from p_user_id then
        raise exception 'User cannot modify another user account'
            using errcode = '42501';
    end if;

    perform 1 from public.accounts where user_id = p_user_id for update;

    select status into v_status
    from public.orders
    where id = p_order_id and user_id = p_user_id
    for update;

    if not found then
        raise exception 'Order not found: %', p_order_id
            using errcode = 'P0007';
    end if;

    if v_status <> 'pendent' then
        raise exception 'Order is not pending: % (%)', p_order_id, v_status
            using errcode = 'P0008';
    end if;

    update public.orders
    set status = 'cancellada'
    where id = p_order_id;

    return jsonb_build_object('order_id', p_order_id, 'status', 'cancellada');
end;
$$;

revoke all on function public.cancel_order(uuid, uuid) from public, anon, authenticated;
grant execute on function public.cancel_order(uuid, uuid) to service_role;
