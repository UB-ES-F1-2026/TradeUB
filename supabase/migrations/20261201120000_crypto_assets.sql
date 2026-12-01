-- US5.7 (#200): criptomonedes al catàleg.
--
-- Afegeix el tipus 'cripto' i cinc criptomonedes al catàleg simulat del Technical Requirement 11. Com la resta
-- d'actius, els noms i els tickers són reals i el preu és simulat: close_price_eur és el preu d'ancoratge del motor
-- de preus (20261127120000_asset_prices.sql), no una cotització real.
--
-- Tercera migració de la cadena SQL del Sprint 3 (després de 20261127120000_asset_prices.sql).
--
-- Després d'aquesta migració, 20261114120000_assets_catalog.sql ja no es pot tornar a executar sola: el seu check de
-- tipus només admet 'accio' i 'etf', i les criptomonedes no el compleixen. Aplicades en ordre, no hi ha cap problema.
--
-- La migració es pot tornar a executar.

-- --- Tipus 'cripto' i ISIN opcional ---
--
-- Les criptomonedes no tenen ISIN. El check de format i l'unique ja admeten null (null no és igual a cap altre
-- valor), així que només cal treure el not null.

alter table public.assets
    drop constraint if exists assets_type_valid,
    add constraint assets_type_valid check (type in ('accio', 'etf', 'cripto')),
    alter column isin drop not null;

-- --- Seed ---
--
-- - close_price_eur: preu d'ancoratge simulat. Tots per sobre de 10 €: el preu s'arrodoneix a 2 decimals, i un
--   preu de cèntims es mouria a salts de diversos punts percentuals.
-- - volatility i drift: més alts que els de les accions (C2). Amb el rellotge de 24 hores, entre 0,015 i 0,03 de
--   volatilitat i entre 0,08 i 0,15 de tendència donen un rang diari d'entre el 3 % i el 10 % (mesurat cada minut
--   durant 40 dies), quan les accions es mouen entre l'1 % i el 3 % per sessió.
-- - daily_change_pct i price_date ja no es fan servir (la variació es calcula), però encara són not null.

insert into public.assets
    (name, ticker, isin, type, close_price_eur, daily_change_pct, price_date, volatility, drift)
values
    ('Bitcoin', 'BTC', null, 'cripto', 85000.00, 0.00, '2026-12-01', 0.0150, 0.0800),
    ('Ethereum', 'ETH', null, 'cripto', 3000.00, 0.00, '2026-12-01', 0.0200, 0.1000),
    ('BNB', 'BNB', null, 'cripto', 600.00, 0.00, '2026-12-01', 0.0200, 0.1000),
    ('Litecoin', 'LTC', null, 'cripto', 90.00, 0.00, '2026-12-01', 0.0250, 0.1200),
    ('Solana', 'SOL', null, 'cripto', 150.00, 0.00, '2026-12-01', 0.0300, 0.1500)
on conflict (ticker) do update set
    name = excluded.name,
    isin = excluded.isin,
    type = excluded.type,
    close_price_eur = excluded.close_price_eur,
    daily_change_pct = excluded.daily_change_pct,
    price_date = excluded.price_date,
    volatility = excluded.volatility,
    drift = excluded.drift;
