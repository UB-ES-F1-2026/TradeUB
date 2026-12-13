-- Tests dels titulars simulats (US17.2, #219) i del seu cos (US17.4, #296) contra un Postgres real amb les migracions
-- aplicades: lectura amb RLS, actiu de cada titular, cap actiu sense titular, cap titular sense cos, valors permesos i
-- una comprovació de suport a la regla de contingut (C3). Tot va dins d'una transacció que es desfà al final. S'executa amb supabase/tests/run.sh.

set client_min_messages = notice;

begin;

-- Esquema de proves: pg_temp no admet GRANT, i la lectura es prova com a authenticated i com a anon
create schema t;
grant usage on schema t to authenticated, anon;

create function t.ok(p_cond boolean, p_name text) returns void
language plpgsql as $$
begin
    if p_cond is not true then
        raise exception 'not ok - %', p_name;
    end if;
    raise notice 'ok - %', p_name;
end $$;

grant execute on function t.ok(boolean, text) to authenticated, anon;

-- --- Seed (C2, C3) ---

do $$
begin
    perform t.ok((select count(*) from public.asset_news) between 25 and 40, 'seed: hi ha uns 30 titulars');
    perform t.ok(
        not exists (select 1 from public.asset_news as n left join public.assets as a on a.id = n.asset_id where a.id is null),
        'seed: cada titular té un actiu del catàleg'
    );
    perform t.ok(
        not exists (select 1 from public.assets as a where not exists (select 1 from public.asset_news as n where n.asset_id = a.id)),
        'seed: cap actiu es queda sense titular, cripto incloses'
    );
    perform t.ok(
        (select count(distinct sector) from public.asset_news) = 8,
        'seed: hi ha titulars dels 8 sectors'
    );
    perform t.ok(
        (select bool_and(image_key = sector) from public.asset_news),
        'seed: cada titular porta la il·lustració del seu sector'
    );
    perform t.ok(
        (select bool_and(sector = 'cripto') from public.asset_news as n join public.assets as a on a.id = n.asset_id where a.type = 'cripto'),
        'seed: els titulars de les cripto són del sector cripto'
    );
    -- Suport a C3: cap xifra, percentatge, import ni resultat. La revisió del contingut és del PO
    perform t.ok(
        not exists (select 1 from public.asset_news where title ~ '[0-9%€$]' or title ~* 'resultat|benefici|cotitza|puja|baixa'),
        'seed: cap titular parla de xifres, preus o resultats'
    );
    -- US17.4: cada titular té el seu cos, de dos o tres paràgrafs separats per una línia en blanc
    perform t.ok(
        not exists (
            select 1 from public.asset_news
            where body is null or cardinality(string_to_array(body, E'\n\n')) not between 2 and 3
        ),
        'cos: cada titular té un cos de dos o tres paràgrafs'
    );
    perform t.ok(
        not exists (select 1 from public.asset_news where body ~ '[0-9%€$]' or body ~* 'resultat|benefici|cotitza|puja|baixa'),
        'cos: cap cos parla de xifres, preus o resultats'
    );
end $$;

-- --- Valors permesos ---

do $$
declare
    v_aapl bigint := (select id from public.assets where ticker = 'AAPL');
begin
    begin
        insert into public.asset_news (asset_id, title, sector, image_key, days_ago, body) values (v_aapl, 'Prova', 'esports', 'esports', 0, 'Prova');
        raise exception 'not ok - valors: un sector desconegut no es pot desar';
    exception when check_violation then
        raise notice 'ok - valors: un sector desconegut no es pot desar';
    end;
    begin
        insert into public.asset_news (asset_id, title, sector, image_key, days_ago, body) values (v_aapl, 'Prova', 'tecnologia', 'tecnologia', 31, 'Prova');
        raise exception 'not ok - valors: days_ago no passa de 30';
    exception when check_violation then
        raise notice 'ok - valors: days_ago no passa de 30';
    end;
    begin
        insert into public.asset_news (asset_id, title, sector, image_key, days_ago) values (v_aapl, 'Prova', 'tecnologia', 'tecnologia', 0);
        raise exception 'not ok - valors: un titular sense cos no es pot desar';
    exception when not_null_violation then
        raise notice 'ok - valors: un titular sense cos no es pot desar';
    end;
    begin
        insert into public.asset_news (asset_id, title, sector, image_key, days_ago, body) values (v_aapl, 'Prova', 'tecnologia', 'tecnologia', 0, '  ');
        raise exception 'not ok - valors: el cos no pot ser buit';
    exception when check_violation then
        raise notice 'ok - valors: el cos no pot ser buit';
    end;
end $$;

-- --- RLS ---
--
-- A Supabase, les taules de public donen select a anon i authenticated per defecte; el stub no ho fa. Amb el permís
-- donat, és el RLS el que decideix.

grant select on public.asset_news to anon, authenticated;

set local role authenticated;
do $$
begin
    perform t.ok((select count(*) from public.asset_news) > 0, 'RLS: un usuari autenticat llegeix els titulars');
    perform t.ok((select count(body) from public.asset_news) > 0, 'RLS: un usuari autenticat llegeix el cos');
end $$;
reset role;

set local role anon;
do $$
begin
    perform t.ok((select count(*) from public.asset_news) = 0, 'RLS: sense sessió no es llegeix cap titular');
end $$;
reset role;

do $$
begin
    perform t.ok(
        not has_table_privilege('authenticated', 'public.asset_news', 'insert')
            and not has_table_privilege('authenticated', 'public.asset_news', 'update')
            and not has_table_privilege('authenticated', 'public.asset_news', 'delete'),
        'RLS: el client no pot escriure titulars'
    );
end $$;

rollback;
