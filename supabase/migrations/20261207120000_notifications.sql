-- US11.1 (#225): avisos de la Bústia.
--
-- Cada avís és una fila de notifications. Els creen triggers, no el backend, perquè l'avís es generi independentment
-- de qui canviï la fila: pg_cron, el backend o Supabase Auth. El text no es desa: el genera el backend a partir de
-- kind i de l'ordre (core/notifications.py), com fa movement_concept a l'historial.
--
-- Columnes:
-- - kind: 'ordre_executada', 'ordre_rebutjada', 'ordre_cancellada', 'contrasenya_canviada' o 'pin_canviat'.
-- - order_id: l'ordre de l'avís. Null als avisos de seguretat (contrasenya i PIN).
-- - read_at: quan s'ha llegit. Null fins que l'usuari obre la Bústia (POST /api/v1/notifications/read).
--
-- El trigger del PIN és a 20261207120100_notifications_pin.sql, perquè supabase/tests/run.sh no crea la taula del PIN.
--
-- Va després de 20261202140000_cancel_order.sql (l'estat 'cancellada'), però no forma part de la cadena SQL del
-- Sprint 3.
--
-- La migració es pot tornar a executar.

create table if not exists public.notifications (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    kind text not null,
    order_id uuid references public.orders (id) on delete cascade,
    created_at timestamptz not null default now(),
    read_at timestamptz,
    constraint notifications_kind_check check (
        kind in ('ordre_executada', 'ordre_rebutjada', 'ordre_cancellada', 'contrasenya_canviada', 'pin_canviat')
    ),
    -- Els avisos d'ordres sempre porten l'ordre, i els de seguretat mai
    constraint notifications_order_check check (
        (kind in ('ordre_executada', 'ordre_rebutjada', 'ordre_cancellada')) = (order_id is not null)
    )
);

-- La Bústia llegeix els avisos de l'usuari del més nou al més antic, i el comptador, els no llegits.
create index if not exists notifications_user_created_at_idx
    on public.notifications (user_id, created_at desc);
create index if not exists notifications_user_unread_idx
    on public.notifications (user_id)
    where read_at is null;
-- Una ordre només es resol una vegada: com a molt un avís per ordre.
create unique index if not exists notifications_order_id_key
    on public.notifications (order_id)
    where order_id is not null;

-- RLS: el client només pot llegir els seus avisos. Sense polítiques d'escriptura: els creen els triggers i els marca
-- com a llegits el backend amb la clau secreta. Com a orders, es revoquen els permisos que Supabase dona per defecte
-- com a segona defensa.
alter table public.notifications enable row level security;

revoke insert, update, delete on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;

drop policy if exists "Users can read their own notifications" on public.notifications;
create policy "Users can read their own notifications"
    on public.notifications for select
    to authenticated
    using ((select auth.uid()) = user_id);

-- --- Ordres ---
--
-- Un avís quan una ordre pendent (US6.6) s'executa o es rebutja a l'obertura, o l'usuari la cancel·la (US6.7). Les
-- ordres que s'executen al moment amb el mercat obert no en generen: es desen ja executades i l'usuari en veu el
-- resultat (US6.3).
--
-- El trigger és diferit (s'executa en confirmar la transacció) perquè execute_due_orders, en una compra, primer marca
-- l'ordre 'rebutjada' i després, si apply_buy no falla, la passa a 'executada'. Cada canvi d'estat deixa un event, i
-- en confirmar la funció només crea l'avís si l'estat de l'event és l'estat final de l'ordre. Així una compra
-- executada no genera també un avís de rebuig. Per això la condició no exigeix old.status = 'pendent': el segon canvi
-- d'aquesta compra és de 'rebutjada' a 'executada'. Cap altre camí canvia l'estat d'una ordre ja resolta.

create or replace function public.notify_order_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if (select status from public.orders where id = new.id) is distinct from new.status then
        return null;
    end if;

    insert into public.notifications (user_id, kind, order_id)
    values (
        new.user_id,
        case new.status
            when 'executada' then 'ordre_executada'
            when 'rebutjada' then 'ordre_rebutjada'
            else 'ordre_cancellada'
        end,
        new.id
    )
    on conflict (order_id) where order_id is not null do nothing;
    return null;
end;
$$;

revoke all on function public.notify_order_status() from public, anon, authenticated;

drop trigger if exists orders_notify_status on public.orders;
create constraint trigger orders_notify_status
    after update of status on public.orders
    deferrable initially deferred
    for each row
    when (old.status is distinct from new.status and new.status in ('executada', 'rebutjada', 'cancellada'))
    execute function public.notify_order_status();

-- --- Contrasenya ---
--
-- Un avís quan Supabase Auth canvia la contrasenya: el canvi des del Perfil (US4.2) i el restabliment (US1.3). No
-- se'n genera cap si abans no n'hi havia (encrypted_password buit), perquè posar-ne una no és canviar-la.

create or replace function public.notify_password_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    insert into public.notifications (user_id, kind)
    values (new.id, 'contrasenya_canviada');
    return null;
end;
$$;

revoke all on function public.notify_password_change() from public, anon, authenticated;

drop trigger if exists users_notify_password_change on auth.users;
create trigger users_notify_password_change
    after update of encrypted_password on auth.users
    for each row
    when (
        coalesce(old.encrypted_password, '') <> ''
        and old.encrypted_password is distinct from new.encrypted_password
    )
    execute function public.notify_password_change();
