import re
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from supabase import Client, PostgrestAPIError

from .deps import get_admin_client, get_user_client

router = APIRouter()

# L'id és el que demana POST /orders/buy per comprar l'actiu triat a la cerca (US6.1).
# El preu i la variació els calcula Postgres a asset_quotes (#191), mai Python, perquè la cerca,
# la compra i la venda donin el mateix preu.
ASSET_COLUMNS = (
    "id, name, ticker, isin, type, price, price_at, daily_change_pct, market_open"
)
ASSET_NOT_FOUND = "No s'ha trobat l'actiu."


@router.get("")
def search_assets(
    response: Response,
    q: str = Query(default=""),
    db: Client = Depends(get_admin_client),
):
    """Cerca actius simulats pel nom, ticker o ISIN, amb la cotització actual.

    Llegeix la vista ``asset_quotes``, que només pot llegir el backend
    (``service_role``): per això fa servir el client d'administració, que ja
    exigeix un token validat. És el catàleg comú, no dades de l'usuari.

    El frontend hi fa una petició cada segon: una sola consulta per petició i
    sense memòria cau (``Cache-Control: no-store``).

    Returns:
        Llista de ``{"id", "name", "ticker", "isin", "type", "price", "price_at",
        "daily_change_pct", "market_open"}`` ordenada pel nom.

    Raises:
        HTTPException: 500 si no es pot llegir la cotització.
    """
    response.headers["Cache-Control"] = "no-store"

    # Conservem només caràcters segurs (lletres, números, espais, guions, punts i &)
    # per evitar trencar la sintaxi de .or_() o injectar comodins (% o _).
    query = re.sub(r"[^\w\s.&-]", "", q, flags=re.UNICODE).strip()

    try:
        assets_query = db.table("asset_quotes").select(ASSET_COLUMNS)
        if len(query) >= 2:
            pattern = f"%{query}%"
            assets_query = assets_query.or_(
                f"name.ilike.{pattern},ticker.ilike.{pattern},isin.ilike.{query}"
            )
        result = assets_query.order("name").execute()
    except PostgrestAPIError as e:
        raise HTTPException(
            status_code=500, detail="No s'ha pogut recuperar el catàleg d'actius"
        ) from e

    return result.data


# Titulars simulats de l'actualitat del mercat (US17.2), de la taula asset_news
# (supabase/migrations/20261202130000_asset_news.sql), amb l'actiu relacionat en
# un embed per la FK asset_id
NEWS_COLUMNS = "id, title, sector, image_key, days_ago, assets(id, ticker, name)"
NEWS_ERROR = "No s'han pogut recuperar les notícies"


# Ha d'anar abans de la fitxa, /{ticker} (US10.1): FastAPI prova les rutes en
# l'ordre en què es declaren, i "news" es llegiria com un ticker (404)
@router.get("/news")
def list_news(db: Client = Depends(get_user_client)):
    """Titulars simulats de l'actualitat del mercat (US17.2, US17.3).

    Per a qualsevol usuari amb sessió: el client de l'usuari ja exigeix un
    token validat, i el RLS d'``asset_news`` només deixa llegir els titulars als
    usuaris autenticats. Una sola consulta, del més recent al més antic.

    La data és avui − ``days_ago``, perquè els titulars no envelleixin. Avui és
    el dia UTC del servidor, com als filtres de l'historial: entre les 00:00 i
    la 01:00 o les 02:00 de Madrid, un titular surt amb la data del dia
    anterior. Per a uns titulars simulats és acceptable, i així no cal
    ``zoneinfo``, que a Windows demana el paquet ``tzdata``.

    Returns:
        Llista de ``{"id", "title", "sector", "image_key", "date", "asset"}``,
        amb ``date`` com a ``AAAA-MM-DD`` i ``asset`` com a ``{"id",
        "ticker", "name"}``.

    Raises:
        HTTPException: 401 sense sessió i 500 si no es poden llegir els
            titulars.
    """
    try:
        result = (
            db.table("asset_news")
            .select(NEWS_COLUMNS)
            .order("days_ago")
            # Desempat perquè l'ordre sigui sempre el mateix
            .order("id")
            .execute()
        )
    except PostgrestAPIError as e:
        raise HTTPException(status_code=500, detail=NEWS_ERROR) from e

    today = datetime.now(UTC).date()
    return [
        {
            "id": row["id"],
            "title": row["title"],
            "sector": row["sector"],
            "image_key": row["image_key"],
            "date": (today - timedelta(days=row["days_ago"])).isoformat(),
            "asset": row["assets"],
        }
        for row in result.data
    ]


@router.get("/{ticker}")
def get_asset(
    ticker: str,
    response: Response,
    db: Client = Depends(get_admin_client),
):
    """Retorna la fitxa d'un actiu amb la mateixa cotització que la cerca."""
    response.headers["Cache-Control"] = "no-store"

    if re.fullmatch(r"[A-Za-z0-9]+", ticker) is None:
        raise HTTPException(status_code=404, detail=ASSET_NOT_FOUND)

    try:
        result = (
            db.table("asset_quotes")
            .select(ASSET_COLUMNS)
            .eq("ticker", ticker.upper())
            .execute()
        )
    except PostgrestAPIError as e:
        raise HTTPException(
            status_code=500, detail="No s'ha pogut recuperar el catàleg d'actius"
        ) from e

    if not result.data:
        raise HTTPException(status_code=404, detail=ASSET_NOT_FOUND)

    return result.data[0]
