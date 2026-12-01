-- US6.6 (#202): ordres amb el mercat tancat.
--
-- Amb el mercat tancat, una compra o una venda no s'executa: queda com a ordre 'pendent' i s'executa a l'obertura
-- (#203). Si a l'obertura no hi ha prou saldo, l'ordre queda 'rebutjada'. Aquesta part de la migració només prepara
-- la taula orders; buy_asset i sell_asset deixen les ordres pendents més avall.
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
-- - idempotency_key: la clau de la capçalera Idempotency-Key de POST /orders/buy i /sell. Única per usuari: si arriba
--   una petició amb una clau ja feta servir, es retorna la mateixa ordre. Les ordres anteriors no en tenen (null no és
--   igual a cap altre valor, així que no xoquen).

alter table public.orders
    alter column price drop not null,
    alter column amount drop not null,
    alter column commission drop not null,
    alter column total drop not null,
    add column if not exists reserved_amount numeric(14, 2),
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
