-- US17.2 (#219): titulars simulats de l'actualitat del mercat.
--
-- Uns 30 titulars en català per al carrusel d'Actius (US17.2) i la fitxa de l'actiu (US17.3). Són simulats, com la
-- resta de dades del catàleg (Technical Requirement 11): el frontend els marca amb "Notícia simulada".
--
-- Columnes:
-- - asset_id: l'actiu relacionat. El clic del carrusel obre la seva fitxa, i la fitxa mostra els seus titulars.
-- - title: el titular. Únic, perquè el seed es pugui tornar a executar.
-- - sector: el sector de l'actiu. Els 7 sectors de #219 i telecomunicacions, per a Telefónica.
-- - image_key: la il·lustració del sector que mostra la targeta (#221). De moment és igual que el sector; és una
--   columna a part perquè un sector en pugui tenir més d'una.
-- - days_ago: fa quants dies es va publicar. La data és avui − days_ago (#220), perquè els titulars no envelleixin.
--
-- Regla de contingut (C3): els titulars parlen del sector o del mercat en general, mai de resultats, notícies o
-- moviments de preu d'una empresa concreta, ni hi surten noms d'empreses, xifres o percentatges. Sense referències a
-- una època de l'any, perquè es veuen igual tot l'any. El PO els revisa abans de fusionar.
--
-- RLS: lectura per als usuaris autenticats i cap escriptura des del client, com a assets.
--
-- No entra a la cadena SQL: no toca les ordres ni els preus. Depèn de 20261201120000_crypto_assets.sql, perquè les
-- cripto també tenen titulars.
--
-- La migració es pot tornar a executar.

create table if not exists public.asset_news (
    id bigint generated always as identity primary key,
    asset_id bigint not null references public.assets (id) on delete cascade,
    title text not null unique,
    sector text not null,
    image_key text not null,
    days_ago integer not null,
    constraint asset_news_sector_valid check (
        sector in ('tecnologia', 'semiconductors', 'consum', 'banca', 'energia', 'telecomunicacions', 'indexats', 'cripto')
    ),
    constraint asset_news_image_key_valid check (
        image_key in ('tecnologia', 'semiconductors', 'consum', 'banca', 'energia', 'telecomunicacions', 'indexats', 'cripto')
    ),
    constraint asset_news_days_ago_range check (days_ago between 0 and 30)
);

create index if not exists asset_news_asset_id_idx on public.asset_news (asset_id);

alter table public.asset_news enable row level security;

drop policy if exists "Els usuaris autenticats poden veure els titulars." on public.asset_news;
create policy "Els usuaris autenticats poden veure els titulars."
    on public.asset_news for select
    to authenticated
    using (true);

-- Sense polítiques d'escriptura el RLS ja les denega; es revoquen els permisos que Supabase dona per defecte com a
-- segona defensa
revoke insert, update, delete on public.asset_news from anon, authenticated;

-- --- Seed ---
--
-- Cada titular s'enllaça amb l'actiu pel ticker. Cada actiu del catàleg en té almenys un, perquè la fitxa de cada
-- actiu tingui notícies (US17.3).

insert into public.asset_news (asset_id, title, sector, image_key, days_ago)
select a.id, v.title, v.sector, v.sector, v.days_ago
from (values
    ('AAPL', 'La demanda de dispositius intel·ligents marca el ritme del sector tecnològic', 'tecnologia', 0),
    ('MSFT', 'Les empreses acceleren la migració dels seus sistemes al núvol', 'tecnologia', 1),
    ('MSFT', 'La intel·ligència artificial generativa arriba a les eines de treball diari', 'tecnologia', 5),
    ('GOOGL', 'La publicitat digital es reorienta cap als formats de vídeo curt', 'tecnologia', 2),
    ('GOOGL', 'Els assistents de veu i la cerca per imatge canvien com busquem a internet', 'tecnologia', 5),
    ('META', 'Europa debat noves normes de transparència per a les xarxes socials', 'tecnologia', 3),
    ('SAP', 'La digitalització de les pimes impulsa la demanda de programari de gestió', 'tecnologia', 4),
    ('NVDA', 'Els centres de dades amplien la inversió en xips per a intel·ligència artificial', 'semiconductors', 0),
    ('ASML', 'La indústria dels semiconductors reforça les cadenes de subministrament a Europa', 'semiconductors', 2),
    ('AMZN', 'El comerç electrònic aposta per entregues el mateix dia a les grans ciutats', 'consum', 1),
    ('TSLA', 'La xarxa de punts de recàrrega per a vehicles elèctrics creix a les ciutats europees', 'consum', 3),
    ('MC', 'El consum de luxe es manté amb el turisme internacional com a motor', 'consum', 2),
    ('ITX', 'El sector tèxtil accelera la traçabilitat de les seves cadenes de producció', 'consum', 0),
    ('SAN', 'La banca europea afronta un període de tipus d''interès estables', 'banca', 1),
    ('SAN', 'Els pagaments amb el mòbil guanyen terreny als comerços de proximitat', 'banca', 4),
    ('IBE', 'Les renovables cobreixen una part creixent de la demanda elèctrica', 'energia', 0),
    ('IBE', 'Les xarxes elèctriques necessiten més inversió per absorbir l''autoconsum', 'energia', 3),
    ('TEF', 'El desplegament de la fibra arriba a més municipis petits', 'telecomunicacions', 1),
    ('TEF', 'Els operadors comparteixen infraestructures per reduir costos', 'telecomunicacions', 5),
    ('EUNL', 'La inversió indexada continua guanyant pes entre els petits estalviadors', 'indexats', 0),
    ('VWRL', 'Diversificar per regions torna a ser el consell més repetit pels gestors', 'indexats', 2),
    ('SXR8', 'La borsa nord-americana concentra l''atenció dels inversors globals', 'indexats', 1),
    ('SXRV', 'Els índexs tecnològics pesen cada cop més a les carteres de renda variable', 'indexats', 3),
    ('XDWD', 'Les comissions baixes dels fons indexats atrauen nous inversors', 'indexats', 4),
    ('IS3N', 'Els mercats emergents tornen a l''agenda dels gestors de fons', 'indexats', 2),
    ('BTC', 'La regulació europea dels criptoactius entra en una nova fase', 'cripto', 0),
    ('ETH', 'Les xarxes de cadena de blocs busquen reduir el consum energètic', 'cripto', 1),
    ('BNB', 'Les plataformes d''intercanvi de criptomonedes reforcen els controls d''identitat', 'cripto', 3),
    ('LTC', 'Els pagaments amb criptomonedes continuen sent minoritaris al comerç', 'cripto', 2),
    ('SOL', 'Els desenvolupadors exploren aplicacions descentralitzades més ràpides', 'cripto', 4)
) as v (ticker, title, sector, days_ago)
join public.assets as a on a.ticker = v.ticker
on conflict (title) do update set
    asset_id = excluded.asset_id,
    sector = excluded.sector,
    image_key = excluded.image_key,
    days_ago = excluded.days_ago;
