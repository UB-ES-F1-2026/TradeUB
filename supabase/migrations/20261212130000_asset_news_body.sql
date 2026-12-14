-- US17.4 (#296): cos de les notícies simulades.
--
-- Afegeix a asset_news (20261202130000_asset_news.sql) el cos que mostra el detall d'una notícia (#297): dos o tres
-- paràgrafs per a cada titular, separats per una línia en blanc. Són simulats, com els titulars.
--
-- Regla de contingut (C3 de #219), la mateixa que els titulars: parlen del sector o del mercat en general, mai de
-- resultats, notícies o moviments de preu d'una empresa concreta, ni hi surten noms d'empreses, xifres o percentatges.
-- Sense referències a una època de l'any, perquè la data dels titulars no envelleix. El PO els revisa abans de
-- fusionar.
--
-- Cada cos s'enllaça amb el seu titular pel títol, que és únic. Després de l'update, body passa a not null: si algun
-- titular es quedés sense cos, la migració fallaria sencera. Per això 20261202130000_asset_news.sql ja no es pot tornar
-- a executar sola després d'aquesta: un titular nou no tindria cos. Aplicades en ordre, no hi ha cap problema.
--
-- El RLS i els permisos d'asset_news no canvien: els usuaris autenticats llegeixen el cos com la resta de columnes.
--
-- La migració es pot tornar a executar.

alter table public.asset_news
    add column if not exists body text;

update public.asset_news as n
set body = v.body
from (values
    (
        'La demanda de dispositius intel·ligents marca el ritme del sector tecnològic',
        E'Els dispositius connectats ocupen cada cop més espais de la vida quotidiana, des del rellotge fins a la cuina. Els fabricants del sector tecnològic ajusten la producció a una demanda que ja no depèn només dels telèfons.\n\nEls analistes coincideixen que el creixement ve sobretot dels serveis associats als aparells: emmagatzematge al núvol, subscripcions i aplicacions. Aquest canvi fa que els ingressos siguin més estables, encara que es venguin menys unitats noves.'
    ),
    (
        'Les empreses acceleren la migració dels seus sistemes al núvol',
        E'Cada cop més empreses deixen els servidors propis i porten les seves aplicacions a centres de dades externs. El motiu més repetit és la flexibilitat: poden ampliar o reduir la capacitat segons la feina de cada moment.\n\nLa migració, però, no és immediata. Moltes organitzacions combinen durant anys sistemes antics i nous, i la formació dels equips sovint és la part més lenta del canvi.'
    ),
    (
        'La intel·ligència artificial generativa arriba a les eines de treball diari',
        E'Els processadors de text, els fulls de càlcul i el correu incorporen assistents que redacten esborranys, resumeixen documents i proposen respostes. El que fa poc semblava experimental ja forma part de moltes oficines.\n\nLes empreses estudien com fer-ne un ús responsable: qui revisa el que escriu l''assistent, quines dades s''hi poden introduir i com es protegeix la informació confidencial.\n\nEls experts recorden que aquestes eines ajuden a guanyar temps, però no substitueixen el criteri de les persones.'
    ),
    (
        'La publicitat digital es reorienta cap als formats de vídeo curt',
        E'Els anunciants desplacen part de la inversió cap a vídeos de pocs segons, pensats per veure''s al mòbil i en vertical. El canvi segueix els hàbits del públic més jove, que passa més temps en aquests formats.\n\nPer a les plataformes, el repte és mesurar bé l''impacte d''aquests anuncis. Per a les marques, aconseguir dir alguna cosa en molt poc temps sense saturar l''usuari.'
    ),
    (
        'Els assistents de veu i la cerca per imatge canvien com busquem a internet',
        E'Fer una pregunta en veu alta o apuntar la càmera a un objecte són maneres cada cop més habituals de buscar informació. Les respostes arriben resumides, sense haver de recórrer una llista d''enllaços.\n\nAquest canvi obliga els mitjans i les botigues en línia a repensar com es fan visibles. Si l''usuari ja no visita la pàgina, cal trobar altres maneres d''arribar-hi.'
    ),
    (
        'Europa debat noves normes de transparència per a les xarxes socials',
        E'Les institucions europees discuteixen com han d''explicar les xarxes socials els criteris que decideixen què veu cada usuari. La proposta posa el focus en els algorismes de recomanació i en la publicitat personalitzada.\n\nLes plataformes defensen que ja ofereixen eines de control, mentre que les associacions de consumidors demanen que siguin més fàcils de trobar i d''entendre. El text definitiu encara ha de passar per diverses rondes de negociació.'
    ),
    (
        'La digitalització de les pimes impulsa la demanda de programari de gestió',
        E'Les petites i mitjanes empreses substitueixen fulls de càlcul i papers per programes que integren la comptabilitat, l''estoc i la facturació. Les noves obligacions de facturació electrònica hi tenen un paper important.\n\nEls proveïdors aposten per versions al núvol amb una quota mensual, més fàcils d''adoptar per a una empresa sense un departament informàtic propi.'
    ),
    (
        'Els centres de dades amplien la inversió en xips per a intel·ligència artificial',
        E'Entrenar i fer servir models d''intel·ligència artificial demana una capacitat de càlcul molt més gran que les aplicacions tradicionals. Els operadors de centres de dades renoven els equips per incorporar processadors especialitzats.\n\nAquesta inversió també té conseqüències fora de la tecnologia: els nous centres consumeixen molta electricitat i aigua per refrigerar-se, i les administracions comencen a demanar plans d''eficiència.'
    ),
    (
        'La indústria dels semiconductors reforça les cadenes de subministrament a Europa',
        E'Després d''anys de dependència de fàbriques llunyanes, Europa vol produir més xips dins del seu territori. Els governs ofereixen ajudes per atreure noves plantes i centres de recerca.\n\nFabricar semiconductors avançats requereix maquinària molt específica i personal altament qualificat. Per això, la formació d''enginyers és tan important com la construcció de les fàbriques.'
    ),
    (
        'El comerç electrònic aposta per entregues el mateix dia a les grans ciutats',
        E'Les botigues en línia multipliquen els petits magatzems als afores de les ciutats per poder entregar les comandes en poques hores. La rapidesa s''ha convertit en un dels arguments principals per competir.\n\nEls ajuntaments miren amb atenció l''augment de furgonetes de repartiment i promouen alternatives com les bicicletes de càrrega i els punts de recollida.'
    ),
    (
        'La xarxa de punts de recàrrega per a vehicles elèctrics creix a les ciutats europees',
        E'Aparcaments públics, supermercats i gasolineres instal·len carregadors per als cotxes elèctrics. Com més punts hi ha, menys por tenen els conductors de quedar-se sense bateria en un trajecte llarg.\n\nEl repte ara és la velocitat de càrrega i la facilitat de pagament: molts usuaris es queixen d''haver de fer servir una aplicació diferent per a cada operador.'
    ),
    (
        'El consum de luxe es manté amb el turisme internacional com a motor',
        E'Les botigues de moda, perfumeria i joieria de gamma alta continuen trobant clients entre els visitants estrangers de les grans capitals. Les compres durant els viatges compensen un consum local més prudent.\n\nLes marques reforcen l''experiència a la botiga, amb atenció personalitzada i espais exclusius, per diferenciar-se de la venda en línia.'
    ),
    (
        'El sector tèxtil accelera la traçabilitat de les seves cadenes de producció',
        E'Els consumidors volen saber on i com s''ha fet la roba que compren. Les empreses tèxtils incorporen etiquetes digitals que expliquen l''origen dels materials i els tallers on s''ha confeccionat cada peça.\n\nLa normativa europea també empeny en aquesta direcció, amb noves exigències sobre reciclatge i informació al client.'
    ),
    (
        'La banca europea afronta un període de tipus d''interès estables',
        E'Després d''una etapa de canvis ràpids en el preu del diner, els bancs centrals europeus mantenen els tipus d''interès sense grans moviments. Les entitats ajusten les seves previsions a aquest escenari més tranquil.\n\nPer als clients, l''estabilitat facilita planificar hipoteques i préstecs. Per als bancs, el repte és créixer en serveis com la gestió d''estalvis i els pagaments.'
    ),
    (
        'Els pagaments amb el mòbil guanyen terreny als comerços de proximitat',
        E'Pagar acostant el telèfon al datàfon ja és habitual a forns, farmàcies i mercats. Molts petits comerços han vist que els clients porten el mòbil més sovint que la cartera.\n\nLes entitats financeres i les empreses de pagaments competeixen per oferir comissions més ajustades als botiguers, que encara veuen el cost de cada transacció com el principal inconvenient.'
    ),
    (
        'Les renovables cobreixen una part creixent de la demanda elèctrica',
        E'Els parcs eòlics i les plantes solars aporten cada any més electricitat a la xarxa. En moments de molt sol o molt vent, gairebé tota la demanda es pot cobrir amb fonts renovables.\n\nEl pas següent és l''emmagatzematge: bateries i altres sistemes que permetin guardar l''energia que sobra per fer-la servir quan la producció renovable és més feble.'
    ),
    (
        'Les xarxes elèctriques necessiten més inversió per absorbir l''autoconsum',
        E'Cada vegada més cases i empreses instal·len plaques solars i aboquen a la xarxa l''energia que no fan servir. Les línies de distribució es van dissenyar per portar l''electricitat en un sol sentit i ara s''hi han d''adaptar.\n\nEls operadors reclamen més inversió en digitalització i en noves connexions per evitar colls d''ampolla i perquè l''autoconsum continuï creixent.'
    ),
    (
        'El desplegament de la fibra arriba a més municipis petits',
        E'La connexió de fibra òptica s''estén a pobles on fins fa poc només hi havia línies lentes. Per a molts municipis rurals és una oportunitat per atreure teletreballadors i noves activitats.\n\nEls operadors combinen fons públics i inversió pròpia per cobrir les zones menys poblades, on desplegar la xarxa és més car per habitant.'
    ),
    (
        'Els operadors comparteixen infraestructures per reduir costos',
        E'Torres de telefonia, canalitzacions i fins i tot antenes es comparteixen cada cop més entre companyies que competeixen pels mateixos clients. Així eviten duplicar inversions en llocs on n''hi ha prou amb una sola xarxa.\n\nEls reguladors vigilen que aquests acords no redueixin la competència i que els usuaris continuïn podent triar entre diverses ofertes.'
    ),
    (
        'La inversió indexada continua guanyant pes entre els petits estalviadors',
        E'Cada vegada més estalviadors trien fons que repliquen un índex sencer en lloc d''intentar escollir empreses concretes. La idea és senzilla: invertir en una mica de tot el mercat i mantenir-ho a llarg termini.\n\nEls experts recorden que la diversificació redueix el risc però no l''elimina, i que convé invertir només els diners que no es necessitaran a curt termini.'
    ),
    (
        'Diversificar per regions torna a ser el consell més repetit pels gestors',
        E'Concentrar tots els estalvis en un sol país fa que la cartera depengui massa de la seva economia. Els gestors recomanen repartir la inversió entre diverses regions del món.\n\nEls fons globals permeten fer-ho amb un sol producte, tot i que cada inversor ha de valorar quin pes vol donar a cada zona segons el seu perfil.'
    ),
    (
        'La borsa nord-americana concentra l''atenció dels inversors globals',
        E'Els mercats dels Estats Units continuen sent els més seguits pels inversors de tot el món, per la mida de les seves empreses i la quantitat d''informació disponible.\n\nAlguns gestors adverteixen que aquesta concentració també és un risc: una part important de les carteres globals depèn de pocs sectors i d''una sola moneda.'
    ),
    (
        'Els índexs tecnològics pesen cada cop més a les carteres de renda variable',
        E'Les empreses tecnològiques ocupen una part creixent dels principals índexs borsaris. Qui inverteix en un fons ampli, sense voler-ho, també té una exposició important a aquest sector.\n\nEls analistes recomanen revisar de tant en tant la composició real de la cartera per comprovar que el repartiment continua sent el que es volia.'
    ),
    (
        'Les comissions baixes dels fons indexats atrauen nous inversors',
        E'El cost de mantenir un fons indexat és molt inferior al de molts fons de gestió activa. A llarg termini, aquesta diferència es nota en el que acaba quedant a l''inversor.\n\nLa competència entre gestores ha reduït encara més les comissions, i molts inversors ara comparen aquest cost abans que qualsevol altra característica.'
    ),
    (
        'Els mercats emergents tornen a l''agenda dels gestors de fons',
        E'Les economies emergents d''Àsia, l''Amèrica Llatina i l''Europa de l''Est tornen a aparèixer en els informes dels gestors. El creixement de la classe mitjana i la industrialització en són els arguments principals.\n\nAquests mercats solen ser més volàtils i depenen més de les monedes i de les primeres matèries. Per això sovint es recomanen com una part petita de la cartera.'
    ),
    (
        'La regulació europea dels criptoactius entra en una nova fase',
        E'Les plataformes que ofereixen criptoactius a Europa han d''obtenir una autorització i complir normes de transparència semblants a les d''altres serveis financers. L''objectiu és protegir els usuaris i reduir els fraus.\n\nPer al sector, la regulació aporta seguretat jurídica, però també més costos de compliment. Algunes empreses petites podrien deixar d''operar o fusionar-se amb d''altres.'
    ),
    (
        'Les xarxes de cadena de blocs busquen reduir el consum energètic',
        E'Els sistemes que validen les transaccions amb càlculs intensius consumeixen molta electricitat. Diverses xarxes han adoptat mecanismes alternatius que necessiten molta menys energia per funcionar.\n\nEl canvi respon a les crítiques ambientals i també a l''interès d''inversors que tenen en compte criteris de sostenibilitat.'
    ),
    (
        'Les plataformes d''intercanvi de criptomonedes reforcen els controls d''identitat',
        E'Per obrir un compte en una plataforma d''intercanvi cada cop cal aportar més documentació: identitat, adreça i, de vegades, l''origen dels fons. Les normes contra el blanqueig de capitals ara també s''apliquen a aquest sector.\n\nAlguns usuaris ho veuen com una pèrdua de privacitat, però les plataformes defensen que la confiança és imprescindible per atreure nous clients.'
    ),
    (
        'Els pagaments amb criptomonedes continuen sent minoritaris al comerç',
        E'Tot i que algunes botigues accepten criptomonedes, la gran majoria de compres es continuen pagant amb targeta o en efectiu. La volatilitat del valor i la lentitud d''algunes xarxes en frenen l''ús quotidià.\n\nLes empreses de pagaments ofereixen convertir l''import a euros a l''instant perquè el comerç no assumeixi riscos, però l''adopció avança a poc a poc.'
    ),
    (
        'Els desenvolupadors exploren aplicacions descentralitzades més ràpides',
        E'Les noves xarxes de cadena de blocs prometen processar moltes més operacions per segon i amb costos més petits. Això obre la porta a aplicacions que abans eren massa lentes, com jocs o mercats digitals.\n\nLa rapidesa, però, sovint implica concessions en la descentralització o en la seguretat, i els desenvolupadors debaten quin equilibri és més raonable.'
    )
) as v (title, body)
where n.title = v.title;

alter table public.asset_news
    alter column body set not null,
    drop constraint if exists asset_news_body_not_empty,
    add constraint asset_news_body_not_empty check (btrim(body) <> '');
