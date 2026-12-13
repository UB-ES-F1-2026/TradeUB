"""Alertes de preu (US15.1, #298).

L'usuari crea una alerta amb un preu objectiu per a un actiu, en veu les
actives i les pot esborrar. Les dispara ``check_price_alerts``, que pg_cron
crida cada minut, i un trigger en crea l'avís a la Bústia
(supabase/migrations/20261213120000_price_alerts.sql).

Només cal la sessió, no la verificació d'identitat: una alerta no és cap
operació. El client no pot escriure a ``price_alerts`` (RLS): les crea i les
esborra el client d'administració, sempre amb el ``sub`` del token.
"""

import re
from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel
from supabase import Client, PostgrestAPIError

from .deps import get_admin_client, get_current_user, get_user_client

router = APIRouter()

ALERTS_TABLE = "price_alerts"
ALERT_COLUMNS = "id, target_price, direction, created_at, assets!inner(ticker)"
RISES = "puja"
FALLS = "baixa"

# numeric(12, 2): com a màxim 10 xifres a la part entera
MAX_TARGET_PRICE = Decimal("9999999999.99")
MAX_TARGET_DECIMALS = 2

ASSET_NOT_FOUND_ERROR = "Actiu no trobat"
ALERT_NOT_FOUND_ERROR = "Alerta no trobada"
INVALID_TARGET_ERROR = "El preu objectiu ha de ser un nombre positiu."
TARGET_DECIMALS_ERROR = "El preu objectiu admet 2 decimals com a màxim."
TARGET_TOO_HIGH_ERROR = "El preu objectiu és massa alt."
TARGET_EQUALS_PRICE_ERROR = "El preu objectiu ha de ser diferent del preu actual."
QUOTE_ERROR = "No s'ha pogut recuperar el preu actual de l'actiu"
CREATE_ERROR = "No s'ha pogut crear l'alerta. Torna-ho a provar."
ALERTS_ERROR = "No s'han pogut recuperar les alertes"
DELETE_ERROR = "No s'ha pogut esborrar l'alerta. Torna-ho a provar."


class AlertRequest(BaseModel):
    """Actiu i preu objectiu d'una alerta.

    ``target_price`` és ``Decimal``: el frontend l'envia com a text perquè no
    passi per un float. Els límits es comproven a ``check_target_price``, amb
    els missatges en català.
    """

    ticker: str
    target_price: Decimal


def _decimals(value: Decimal) -> int:
    """Decimals significatius: 2 per a "1.25", 0 per a "1.000" o "100"."""
    return max(-value.normalize().as_tuple().exponent, 0)


def check_target_price(target_price: Decimal) -> None:
    """Comprova que el preu objectiu és positiu, amb 2 decimals com a màxim i
    dins del que admet la columna.

    Raises:
        HTTPException: 422 amb el motiu.
    """
    if target_price <= 0:
        raise HTTPException(status_code=422, detail=INVALID_TARGET_ERROR)
    if _decimals(target_price) > MAX_TARGET_DECIMALS:
        raise HTTPException(status_code=422, detail=TARGET_DECIMALS_ERROR)
    if target_price > MAX_TARGET_PRICE:
        raise HTTPException(status_code=422, detail=TARGET_TOO_HIGH_ERROR)


def _valid_ticker(ticker: str) -> bool:
    return re.fullmatch(r"[A-Za-z0-9]+", ticker) is not None


def _price_text(price) -> str:
    """Preu com a text amb 2 decimals ("250.00"): PostgREST retorna el
    numeric com a número o com a text."""
    return f"{Decimal(str(price)):.2f}"


def _alert(row: dict, ticker: str) -> dict:
    return {
        "id": row["id"],
        "ticker": ticker,
        "target_price": _price_text(row["target_price"]),
        "direction": row["direction"],
        "created_at": row["created_at"],
    }


@router.post("", status_code=status.HTTP_201_CREATED)
def create_alert(
    body: AlertRequest,
    user=Depends(get_current_user),
    admin: Client = Depends(get_admin_client),
):
    """Crea una alerta de preu per a un actiu.

    La direcció surt del preu actual (``asset_quotes``, el mateix que la
    fitxa): 'puja' si l'objectiu és més alt, 'baixa' si és més baix.

    Returns:
        L'alerta creada, amb ``id``, ``ticker``, ``target_price`` (text amb 2
        decimals), ``direction`` i ``created_at``.

    Raises:
        HTTPException: 404 si l'actiu no existeix, 422 si el preu objectiu
            no és positiu, té més de 2 decimals o és igual al preu actual, i
            500 si no es pot llegir el preu o desar l'alerta.
    """
    check_target_price(body.target_price)
    if not _valid_ticker(body.ticker):
        raise HTTPException(status_code=404, detail=ASSET_NOT_FOUND_ERROR)

    try:
        quote = (
            admin.table("asset_quotes")
            .select("id, ticker, price")
            .eq("ticker", body.ticker.upper())
            .execute()
        )
    except PostgrestAPIError as e:
        raise HTTPException(status_code=500, detail=QUOTE_ERROR) from e
    if not quote.data:
        raise HTTPException(status_code=404, detail=ASSET_NOT_FOUND_ERROR)

    asset = quote.data[0]
    price = Decimal(str(asset["price"]))
    if body.target_price == price:
        raise HTTPException(status_code=422, detail=TARGET_EQUALS_PRICE_ERROR)

    try:
        response = (
            admin.table(ALERTS_TABLE)
            .insert(
                {
                    "user_id": user["sub"],
                    "asset_id": asset["id"],
                    "target_price": str(body.target_price),
                    "direction": RISES if body.target_price > price else FALLS,
                }
            )
            .execute()
        )
    except PostgrestAPIError as e:
        raise HTTPException(status_code=500, detail=CREATE_ERROR) from e

    return _alert(response.data[0], asset["ticker"])


@router.get("")
def list_alerts(
    ticker: str | None = None,
    user=Depends(get_current_user),
    db: Client = Depends(get_user_client),
):
    """Alertes actives de l'usuari, de la més nova a la més antiga.

    Es llegeixen amb el client de l'usuari perquè s'apliqui la RLS de
    ``price_alerts`` i, a més, es filtren pel ``sub`` del token. Les
    disparades no hi surten: l'avís ja és a la Bústia.

    Args:
        ticker: si s'indica, només les d'aquest actiu (la fitxa).

    Returns:
        ``{"alerts": [...]}``, amb els camps de ``create_alert``.

    Raises:
        HTTPException: 500 si no es poden llegir.
    """
    if ticker is not None and not _valid_ticker(ticker):
        return {"alerts": []}

    try:
        query = (
            db.table(ALERTS_TABLE)
            .select(ALERT_COLUMNS)
            .eq("user_id", user["sub"])
            .is_("triggered_at", "null")
        )
        if ticker is not None:
            query = query.eq("assets.ticker", ticker.upper())
        response = (
            query.order("created_at", desc=True)
            # Desempat, perquè l'ordre sigui estable
            .order("id", desc=True)
            .execute()
        )
    except PostgrestAPIError as e:
        raise HTTPException(status_code=500, detail=ALERTS_ERROR) from e

    return {"alerts": [_alert(row, row["assets"]["ticker"]) for row in response.data]}


@router.delete("/{alert_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_alert(
    alert_id: str,
    user=Depends(get_current_user),
    admin: Client = Depends(get_admin_client),
):
    """Esborra una alerta activa de l'usuari.

    Una alerta disparada no es pot esborrar: és la que dona el text al seu
    avís de la Bústia.

    Raises:
        HTTPException: 404 si l'alerta no existeix, no és de l'usuari o ja
            s'ha disparat, i 500 si no es pot esborrar.
    """
    try:
        alert_id = str(UUID(alert_id))
    except ValueError as e:
        raise HTTPException(status_code=404, detail=ALERT_NOT_FOUND_ERROR) from e

    try:
        response = (
            admin.table(ALERTS_TABLE)
            .delete()
            .eq("id", alert_id)
            .eq("user_id", user["sub"])
            .is_("triggered_at", "null")
            .execute()
        )
    except PostgrestAPIError as e:
        raise HTTPException(status_code=500, detail=DELETE_ERROR) from e

    if not response.data:
        raise HTTPException(status_code=404, detail=ALERT_NOT_FOUND_ERROR)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
