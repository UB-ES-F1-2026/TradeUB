-- US7.2: exposa l'actiu associat a cada ordre per filtrar l'historial.
-- CREATE OR REPLACE VIEW no permet afegir ni reordenar columnes d'una vista
-- existent. Es recrea perquè asset_id s'intercala abans de status.
drop view if exists public.account_history;

create view public.account_history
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
    o.asset_id,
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
    o.asset_id,
    o.status,
    o.units,
    a.ticker,
    o.status = 'pendent'
from public.orders as o
join public.assets as a on a.id = o.asset_id
where o.cash_movement_id is null;

revoke all on public.account_history from public, anon;
grant select on public.account_history to authenticated, service_role;
