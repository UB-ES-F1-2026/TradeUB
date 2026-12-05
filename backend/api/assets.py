import re
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from supabase import Client, PostgrestAPIError

from .deps import get_admin_client

router = APIRouter()

# L'id és el que demana POST /orders/buy per comprar l'actiu triat a la cerca (US6.1).
# El preu i la variació els calcula Postgres a asset_quotes (#191), mai Python, perquè la cerca,
# la compra i la venda donin el mateix preu.
ASSET_COLUMNS = (
    "id, name, ticker, isin, type, price, price_at, daily_change_pct, market_open"
)
ASSET_NOT_FOUND = "No s'ha trobat l'actiu."
PRICE_RANGES = {
    "1D": (timedelta(days=1), "1 minute"),
    "1S": (timedelta(days=7), "15 minutes"),
    "1M": (timedelta(days=30), "1 hour"),
    "1A": (timedelta(days=365), "1 day"),
}
try:
    MADRID = ZoneInfo("Europe/Madrid")
except ZoneInfoNotFoundError:
    MADRID = datetime.now().astimezone().tzinfo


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


def _previous_weekday(day):
    day -= timedelta(days=1)
    while day.weekday() > 4:
        day -= timedelta(days=1)
    return day


def _session_bounds(day):
    start = datetime.combine(day, time(7, 30), tzinfo=MADRID)
    end = datetime.combine(day, time(22, 59, 59), tzinfo=MADRID)
    return start.astimezone(UTC), end.astimezone(UTC)


def _last_session_day(now):
    local = now.astimezone(MADRID)
    if local.weekday() > 4:
        return _previous_weekday(local.date() + timedelta(days=1))
    if local.time() < time(7, 30):
        return _previous_weekday(local.date())
    return local.date()


@router.get("/{ticker}/prices")
def get_asset_prices(
    ticker: str,
    response: Response,
    range: str = Query(default="1D"),
    db: Client = Depends(get_admin_client),
):
    """Retorna l'històric simulat de preus d'un actiu, ordenat cronològicament."""
    response.headers["Cache-Control"] = "no-store"
    if range not in PRICE_RANGES:
        raise HTTPException(status_code=422, detail="Rang de preus no vàlid")
    if re.fullmatch(r"[A-Za-z0-9]+", ticker) is None:
        raise HTTPException(status_code=404, detail=ASSET_NOT_FOUND)

    try:
        quote = (
            db.table("asset_quotes")
            .select(ASSET_COLUMNS)
            .eq("ticker", ticker.upper())
            .execute()
        )
    except PostgrestAPIError as e:
        raise HTTPException(
            status_code=500, detail="No s'ha pogut recuperar l'històric de preus"
        ) from e
    if not quote.data:
        raise HTTPException(status_code=404, detail=ASSET_NOT_FOUND)

    asset = quote.data[0]
    now = datetime.now(UTC)
    duration, step = PRICE_RANGES[range]
    if asset["type"] == "cripto":
        start, end = now - duration, now
    elif range == "1D" and asset["market_open"]:
        start, end = _session_bounds(now.astimezone(MADRID).date())[0], now
    elif range == "1D":
        session_day = _last_session_day(now)
        start, end = _session_bounds(session_day)
    elif range == "1A":
        end = now
        start_day = now.astimezone(MADRID).date() - duration
        start = datetime.combine(start_day, time.min, tzinfo=MADRID).astimezone(UTC)
    else:
        start, end = now - duration, now

    try:
        points_result = db.rpc(
            "asset_price_series",
            {
                "p_asset_id": asset["id"],
                "p_from": start.isoformat(),
                "p_to": end.isoformat(),
                "p_step": step,
            },
        ).execute()
        points = [
            {"at": point["at"], "price": point["price"]}
            for point in (points_result.data or [])
        ]
        if range == "1D":
            reference_at = (
                now - timedelta(hours=24)
                if asset["type"] == "cripto"
                else _session_bounds(_previous_weekday(
                    (now if asset["market_open"] else end).astimezone(MADRID).date()
                ))[1]
            )
            reference_result = db.rpc(
                "asset_price",
                {"p_asset_id": asset["id"], "p_at": reference_at.isoformat()},
            ).execute()
            reference_price = reference_result.data
        else:
            reference_price = points[0]["price"] if points else None
    except PostgrestAPIError as e:
        raise HTTPException(
            status_code=500, detail="No s'ha pogut recuperar l'històric de preus"
        ) from e

    return {
        "range": range,
        "market_open": asset["market_open"],
        "reference_price": reference_price,
        "points": points,
    }
