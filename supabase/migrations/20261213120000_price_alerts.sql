-- US15.1 (#298): alertes de preu.
--
-- L'usuari crea una alerta amb un preu objectiu per a un actiu. Cada minut, check_price_alerts compara les actives amb
-- el preu actual (asset_price) i, si s'ha arribat a l'objectiu, la marca com a disparada. Un trigger hi crea l'avís
-- 'alerta_preu' a la Bústia (US11.1).
--
-- Columnes:
-- - direction: 'puja' si l'objectiu és més alt que el preu en crear-la, 'baixa' si és més baix. La calcula el backend
--   (api/alerts.py), que rebutja un objectiu igual al preu actual.
-- - triggered_at: quan s'ha disparat. Null mentre és activa.
--
-- Simplificació: es compara cada minut amb el preu d'aquell instant. Un pic de menys d'un minut que toqui l'objectiu i
-- torni enrere es pot perdre.
--
-- Va després de 20261207120000_notifications.sql (la taula d'avisos) i de 20261212120000_asset_price_noise.sql (l'última
-- versió de asset_price).
--
-- La migració es pot tornar a executar.

create table if not exists public.price_alerts (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    asset_id bigint not null references public.assets (id) on delete cascade,
    target_price numeric(12, 2) not null,
    direction text not null,
    created_at timestamptz not null default now(),
    triggered_at timestamptz,
    constraint price_alerts_target_price_check check (target_price > 0),
    constraint price_alerts_direction_check check (direction in ('puja', 'baixa'))
);

-- La fitxa llegeix les alertes actives de l'usuari per a un actiu, i check_price_alerts, totes les actives.
create index if not exists price_alerts_user_asset_active_idx
    on public.price_alerts (user_id, asset_id)
    where triggered_at is null;
create index if not exists price_alerts_active_idx
    on public.price_alerts (asset_id)
    where triggered_at is null;

-- RLS: el client només pot llegir les seves alertes. Les crea i les esborra el backend amb la clau secreta, i les
-- dispara check_price_alerts. Com a notifications, es revoquen els permisos que Supabase dona per defecte com a
-- segona defensa.
alter table public.price_alerts enable row level security;

revoke insert, update, delete on public.price_alerts from anon, authenticated;
grant select on public.price_alerts to authenticated;

drop policy if exists "Users can read their own price alerts" on public.price_alerts;
create policy "Users can read their own price alerts"
    on public.price_alerts for select
    to authenticated
    using ((select auth.uid()) = user_id);

-- --- Avís a la Bústia ---
--
-- Nou tipus 'alerta_preu', amb l'alerta a price_alert_id. El text el genera el backend (core/notifications.py) a
-- partir de l'alerta: el ticker, l'objectiu i la direcció. Les alertes disparades no es poden esborrar
-- (api/alerts.py), així que l'avís no perd l'alerta; el "on delete cascade" és per quan s'esborra l'usuari o l'actiu.

alter table public.notifications
    add column if not exists price_alert_id uuid references public.price_alerts (id) on delete cascade;

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (
    kind in (
        'ordre_executada', 'ordre_rebutjada', 'ordre_cancellada', 'contrasenya_canviada', 'pin_canviat', 'alerta_preu'
    )
);

-- Els avisos d'alerta sempre porten l'alerta, i els altres mai
alter table public.notifications drop constraint if exists notifications_price_alert_check;
alter table public.notifications add constraint notifications_price_alert_check check (
    (kind = 'alerta_preu') = (price_alert_id is not null)
);

-- Una alerta només es dispara una vegada: com a molt un avís per alerta.
create unique index if not exists notifications_price_alert_id_key
    on public.notifications (price_alert_id)
    where price_alert_id is not null;

create or replace function public.notify_price_alert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    insert into public.notifications (user_id, kind, price_alert_id)
    values (new.user_id, 'alerta_preu', new.id)
    on conflict (price_alert_id) where price_alert_id is not null do nothing;
    return null;
end;
$$;

revoke all on function public.notify_price_alert() from public, anon, authenticated;

drop trigger if exists price_alerts_notify_triggered on public.price_alerts;
create trigger price_alerts_notify_triggered
    after update of triggered_at on public.price_alerts
    for each row
    when (old.triggered_at is null and new.triggered_at is not null)
    execute function public.notify_price_alert();

-- --- Comprovació ---
--
-- check_price_alerts(): marca com a disparades les alertes actives que han arribat a l'objectiu amb el preu d'ara:
-- una 'puja' si el preu és igual o més alt que l'objectiu, una 'baixa' si és igual o més baix. El preu de cada actiu
-- es calcula una sola vegada. Amb el mercat tancat, asset_price és el del tancament i no canvia: no dispara res que no
-- s'hagués disparat abans. Retorna quantes n'ha disparat.

create or replace function public.check_price_alerts()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_triggered integer;
begin
    with prices as (
        select a.asset_id, public.asset_price(a.asset_id, now()) as price
        from (select distinct asset_id from public.price_alerts where triggered_at is null) as a
    )
    update public.price_alerts as pa
    set triggered_at = now()
    from prices as p
    where pa.asset_id = p.asset_id
        and pa.triggered_at is null
        and (
            (pa.direction = 'puja' and p.price >= pa.target_price)
            or (pa.direction = 'baixa' and p.price <= pa.target_price)
        );

    get diagnostics v_triggered = row_count;
    return v_triggered;
end;
$$;

revoke all on function public.check_price_alerts() from public, anon, authenticated;
grant execute on function public.check_price_alerts() to service_role;

-- --- Programació amb pg_cron ---
--
-- Cada minut, com execute_due_orders (20261202120000_order_execution.sql), si l'extensió pg_cron està activada. Al
-- Postgres de la CI no ho està, i els tests criden check_price_alerts directament. cron.schedule substitueix la tasca
-- que ja té el mateix nom, així que la migració es pot tornar a executar.

do $$
begin
    if exists (select 1 from pg_extension where extname = 'pg_cron') then
        perform cron.schedule('check-price-alerts', '* * * * *', 'select public.check_price_alerts()');
    end if;
end $$;
