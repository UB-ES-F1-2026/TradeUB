-- US5.8 (#295): preus simulats més realistes, sense sinus.
--
-- Torna a definir asset_price (l'última versió és a 20261201120000_crypto_assets.sql) amb la mateixa signatura i el
-- mateix rellotge. Els sinus de la tendència i del dia, que feien un dibuix massa regular i periòdic, es canvien per
-- soroll fractal determinista (value noise): sembla una passejada aleatòria, no té període i es calcula en temps
-- constant. La cerca, la compra, la venda, les ordres pendents i els gràfics continuen llegint el preu d'aquí.
--
-- Canvia els preus passats: en aplicar-la, els gràfics i el guany o pèrdua de les posicions obertes canvien una sola
-- vegada. Les ordres executades guarden el seu preu (orders.price) i no es toquen. Cal avisar l'equip abans
-- d'aplicar-la.
--
-- La migració es pot tornar a executar.

-- --- Paràmetres de cada actiu (C2) ---
--
-- Amb el soroll, la mateixa volatility mou el preu menys que amb els sinus: es recalibra perquè el rang diari quedi
-- com ara, mesurat cada minut durant 40 sessions (40 dies per a les cripto), en diverses finestres de l'any:
-- - Accions i ETF: el valor d'abans × 1,95. Rang diari d'entre l'1,0 % i el 2,9 %. Les accions es mouen més que els ETF.
-- - Cripto: entre 0,0323 i 0,0475, una diferència més petita que abans entre la que menys es mou i la que més. Amb
--   soroll, el rang varia més d'un dia a l'altre, i amb la diferència d'abans (×2) no cabia entre el 3 % i el 10 %.
--   Rang de 24 hores d'entre el 3,3 % i el 9,4 %.
-- - drift no canvia: la tendència continua sent de ±2–5 % (±8–15 % les cripto) en unes sis setmanes.

update public.assets as a
set volatility = v.volatility
from (values
    ('AAPL', 0.0156),
    ('MSFT', 0.0148),
    ('AMZN', 0.0164),
    ('GOOGL', 0.0156),
    ('NVDA', 0.0179),
    ('TSLA', 0.0179),
    ('META', 0.0168),
    ('ASML', 0.0164),
    ('SAP', 0.0148),
    ('MC', 0.0152),
    ('ITX', 0.0148),
    ('SAN', 0.0160),
    ('IBE', 0.0140),
    ('TEF', 0.0140),
    ('EUNL', 0.0113),
    ('VWRL', 0.0113),
    ('SXR8', 0.0117),
    ('SXRV', 0.0133),
    ('XDWD', 0.0113),
    ('IS3N', 0.0129),
    ('BTC', 0.0323),
    ('ETH', 0.0380),
    ('BNB', 0.0380),
    ('LTC', 0.0437),
    ('SOL', 0.0475)
) as v (ticker, volatility)
where a.ticker = v.ticker;

-- El valor per defecte d'un actiu nou, també × 1,95
alter table public.assets
    alter column volatility set default 0.0140;

-- --- Preu ---
--
-- Fórmula, sobre el rellotge m (crypto_seconds per a les cripto, market_seconds per a la resta, com abans):
--
--   preu = close_price_eur × exp(drift × tendència + volatility × dins del dia + 0,0005 × soroll per segon)
--
-- Tendència i dins del dia són sumes d'octaves de value noise. Cada octava té un període: el rellotge es parteix en
-- trams d'aquesta durada, cada extrem de tram (node) té un valor entre −1 i 1, i entre dos nodes el preu passa de l'un
-- a l'altre amb la corba suau 3t² − 2t³ (sense salts ni canvis bruscos de pendent). El valor de cada node surt dels 32
-- primers bits de l'md5 de (actiu, octava, node), com el soroll per segon: md5 dona el mateix a qualsevol versió de
-- Postgres, i així el preu és determinista i els preus passats no canvien.
--
-- - Tendència: octaves de 30 i 8 sessions (pesos 0,65 i 0,35). Puja i baixa durant setmanes, sense repetir-se.
-- - Dins del dia: octaves de soroll de 8 h, 45 min, 15 min i 5 min, i una octava guia de 2,5 h (pes 0,45). La guia
--   garanteix que cada dia el preu es mogui prou: els seus nodes alternen el signe, amb una amplitud a l'atzar
--   d'entre 0,7 i 1. Perquè no torni a semblar una ona, cada node és a un instant a l'atzar dins del seu tram: cada
--   pujada o baixada dura entre 15 min i 4 h 45 min.
-- - Soroll per segon: ±0,05 %, el mateix que abans.
-- Per a les cripto els períodes són de segons reals: el seu dia de 24 hores té més trams, i es mouen més.
--
-- Es calcula en temps constant (15 md5 per preu), perquè els gràfics (US10.2) en demanen centenars de punts. exp() fa
-- que el preu no sigui mai negatiu ni zero. La fórmula és contínua en el rellotge: amb el mercat tancat m no avança i
-- l'obertura continua el preu del tancament, sense salt. Arrodonit a 2 decimals. Si l'actiu no existeix, retorna null.

create or replace function public.asset_price(p_asset_id bigint, p_at timestamptz default now())
returns numeric
language plpgsql
stable
set search_path = ''
as $$
declare
    -- Octaves de soroll: període en segons de rellotge i pes. Les dues primeres són la tendència (× drift); la resta,
    -- dins del dia (× volatility)
    c_periods constant double precision[] := array[30 * 55800, 8 * 55800, 28800, 2700, 900, 300];
    c_weights constant double precision[] := array[0.65, 0.35, 0.20, 0.15, 0.10, 0.10];
    -- Octava guia, la setena (6 comptant des de 0, com al hash)
    c_guide_period constant double precision := 9000;
    c_guide_weight constant double precision := 0.45;
    v_type text;
    v_close double precision;
    v_volatility double precision;
    v_drift double precision;
    v_m double precision;
    v_x double precision;
    v_node bigint;
    v_t double precision;
    v_from double precision;
    v_to double precision;
    v_hash text;
    v_cell bigint;
    v_other bigint;
    v_at double precision;
    v_other_at double precision;
    v_value double precision;
    v_other_value double precision;
    v_trend double precision := 0;
    v_day double precision := 0;
    v_noise double precision;
begin
    select type, close_price_eur, volatility, drift into v_type, v_close, v_volatility, v_drift
    from public.assets
    where id = p_asset_id;

    if not found then
        return null;
    end if;

    v_m := case when v_type = 'cripto' then public.crypto_seconds(p_at) else public.market_seconds(p_at) end;

    -- Octaves de soroll
    for k in 0 .. 5 loop
        v_x := v_m / c_periods[k + 1];
        v_node := floor(v_x)::bigint;
        v_t := v_x - v_node;

        -- Valor dels dos nodes del tram, entre −1 i 1
        v_from := ('x' || substr(md5(p_asset_id::text || ':' || k || ':' || v_node), 1, 8))::bit(32)::integer
            / 2147483648.0;
        v_to := ('x' || substr(md5(p_asset_id::text || ':' || k || ':' || (v_node + 1)), 1, 8))::bit(32)::integer
            / 2147483648.0;

        -- Del primer node al segon amb la corba suau 3t² − 2t³
        if k < 2 then
            v_trend := v_trend + c_weights[k + 1] * (v_from + (v_to - v_from) * v_t * v_t * (3 - 2 * v_t));
        else
            v_day := v_day + c_weights[k + 1] * (v_from + (v_to - v_from) * v_t * v_t * (3 - 2 * v_t));
        end if;
    end loop;

    -- Octava guia. Cada tram té un node: a un instant a l'atzar entre el 5 % i el 95 % del tram (els 32 primers bits
    -- de l'md5), positiu als trams parells i negatiu als senars, amb una amplitud d'entre 0,7 i 1 (els 32 següents).
    -- Els dos nodes que envolten m són el del tram de m i el de l'anterior o el següent.
    v_cell := floor(v_m / c_guide_period)::bigint;
    v_hash := md5(p_asset_id::text || ':6:' || v_cell);
    v_at := c_guide_period * (v_cell + 0.5 + 0.45 * (('x' || substr(v_hash, 1, 8))::bit(32)::integer / 2147483648.0));
    v_value := (case when v_cell % 2 = 0 then 1 else -1 end)
        * (0.7 + 0.3 * abs(('x' || substr(v_hash, 9, 8))::bit(32)::integer / 2147483648.0));

    v_other := case when v_m >= v_at then v_cell + 1 else v_cell - 1 end;
    v_hash := md5(p_asset_id::text || ':6:' || v_other);
    v_other_at := c_guide_period * (v_other + 0.5 + 0.45 * (('x' || substr(v_hash, 1, 8))::bit(32)::integer / 2147483648.0));
    v_other_value := (case when v_other % 2 = 0 then 1 else -1 end)
        * (0.7 + 0.3 * abs(('x' || substr(v_hash, 9, 8))::bit(32)::integer / 2147483648.0));

    if v_other > v_cell then
        v_t := (v_m - v_at) / (v_other_at - v_at);
        v_day := v_day + c_guide_weight * (v_value + (v_other_value - v_value) * v_t * v_t * (3 - 2 * v_t));
    else
        v_t := (v_m - v_other_at) / (v_at - v_other_at);
        v_day := v_day + c_guide_weight * (v_other_value + (v_value - v_other_value) * v_t * v_t * (3 - 2 * v_t));
    end if;

    -- Soroll de cada segon, entre −0,05 % i +0,05 %: els 32 primers bits de l'md5 de (actiu, segon), entre −1 i 1
    v_noise := ('x' || substr(md5(p_asset_id::text || ':' || v_m::bigint::text), 1, 8))::bit(32)::integer / 2147483648.0;

    return round((v_close * exp(v_drift * v_trend + v_volatility * v_day + 0.0005 * v_noise))::numeric, 2);
end;
$$;

revoke all on function public.asset_price(bigint, timestamptz) from public, anon, authenticated;
grant execute on function public.asset_price(bigint, timestamptz) to service_role;
