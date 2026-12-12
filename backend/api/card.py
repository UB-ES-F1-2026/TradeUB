from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from supabase import Client, PostgrestAPIError

from core.card import (
    CARD_NOT_ACTIVE_CODE,
    IDEMPOTENCY_KEY_REUSED_CODE,
    INSUFFICIENT_BALANCE_CODE,
    pay_with_card,
)

from .deps import get_admin_client, get_user_client, require_verified_user
from .orders import (
    ASSET_NOT_FOUND_ERROR,
    IDEMPOTENCY_KEY_REUSED_ERROR,
    require_idempotency_key,
)

router = APIRouter()

CARD_ERROR = "No s'ha pogut recuperar la targeta"
ACTIVATE_ERROR = "No s'ha pogut activar la targeta. Torna-ho a provar."
MERCHANT_ERROR = "Cal indicar el comerç."
AMOUNT_ERROR = "L'import ha de ser superior a 0 €."
INSUFFICIENT_BALANCE_ERROR = "Saldo insuficient"
CARD_NOT_ACTIVE_ERROR = "Cal activar la targeta abans de pagar."
PAYMENT_ERROR = "No s'ha pogut processar el pagament. El teu saldo no ha canviat."


@router.get("")
def get_card(
    user=Depends(require_verified_user),
    db: Client = Depends(get_user_client),
):
    """Targeta simulada de l'usuari verificat (US20.1, C1).

    Returns:
        ``{"asset": {"id", "ticker", "name"}, "round_up_pending"}``. Si encara
        no l'ha activat, ``asset`` és null i l'acumulat és 0.

    Raises:
        HTTPException: 403 si l'usuari no està verificat i 500 si no es pot
            llegir la targeta.
    """
    try:
        rows = (
            db.table("cards")
            .select("round_up_pending, assets(id, ticker, name)")
            .eq("user_id", user["sub"])
            .execute()
        ).data
    except PostgrestAPIError as e:
        raise HTTPException(status_code=500, detail=CARD_ERROR) from e
    if not rows:
        return {"asset": None, "round_up_pending": Decimal(0)}
    return {
        "asset": rows[0]["assets"],
        "round_up_pending": Decimal(str(rows[0]["round_up_pending"])),
    }


class CardSettings(BaseModel):
    """Actiu on s'inverteixen els arrodoniments."""

    ticker: str


@router.put("")
def activate_card(
    data: CardSettings,
    user=Depends(require_verified_user),
    admin: Client = Depends(get_admin_client),
):
    """Activa la targeta simulada o en canvia l'actiu (US20.1, C1).

    L'upsert només escriu l'actiu: si la targeta ja existia, l'acumulat es
    manté.

    Returns:
        El mateix que ``GET /card``.

    Raises:
        HTTPException: 403 si l'usuari no està verificat, 404 si l'actiu no
            existeix i 500 si no es pot desar.
    """
    try:
        assets = (
            admin.table("assets")
            .select("id, ticker, name")
            .eq("ticker", data.ticker.strip().upper())
            .execute()
        ).data
        if not assets:
            raise HTTPException(status_code=404, detail=ASSET_NOT_FOUND_ERROR)
        rows = (
            admin.table("cards")
            .upsert(
                {"user_id": user["sub"], "asset_id": assets[0]["id"]},
                on_conflict="user_id",
            )
            .execute()
        ).data
    except PostgrestAPIError as e:
        raise HTTPException(status_code=500, detail=ACTIVATE_ERROR) from e
    return {
        "asset": assets[0],
        "round_up_pending": Decimal(str(rows[0]["round_up_pending"])),
    }


class CardPayment(BaseModel):
    """Comerç i import del pagament, en euros i amb dos decimals com a màxim.

    Com a l'ingrés, més decimals o un valor que no sigui un número retornen el
    422 de Pydantic. ``max_digits`` és el límit de numeric(14, 2).
    """

    merchant: str = Field(max_length=80)
    amount: Decimal = Field(max_digits=14, decimal_places=2)


@router.post("/payments", status_code=status.HTTP_201_CREATED)
def create_card_payment(
    data: CardPayment,
    idempotency_key: str = Depends(require_idempotency_key),
    user=Depends(require_verified_user),
    admin: Client = Depends(get_admin_client),
):
    """Pagament simulat amb arrodoniment (US20.1, C2 i C3).

    El pagament, l'arrodoniment i la inversió es fan alhora amb
    ``pay_with_card``. Una petició amb una clau ja feta servir torna el mateix
    pagament, també amb 201 i ``replayed`` cert.

    Returns:
        ``payment_id``, ``replayed``, ``merchant``, ``amount``, ``round_up``
        (l'arrodoniment d'aquest pagament), ``round_up_pending`` (l'acumulat),
        ``balance`` i ``investment``: null o la compra que ha provocat, amb
        ``order_id``, ``status`` ('executada', o 'pendent' amb el mercat
        tancat) i ``amount``.

    Raises:
        HTTPException: 400 si falta la clau d'idempotència, 403 si l'usuari no
            està verificat, 409 si la clau és d'un altre pagament, 422 si el
            comerç o l'import no són vàlids, la targeta no està activada o no
            hi ha prou saldo disponible, i 500 si la base de dades no l'ha
            pogut processar (no es desa cap canvi).
    """
    merchant = data.merchant.strip()
    if not merchant:
        raise HTTPException(status_code=422, detail=MERCHANT_ERROR)
    if data.amount <= 0:
        raise HTTPException(status_code=422, detail=AMOUNT_ERROR)

    try:
        return pay_with_card(admin, user["sub"], merchant, data.amount, idempotency_key)
    except PostgrestAPIError as e:
        if e.code == INSUFFICIENT_BALANCE_CODE:
            raise HTTPException(
                status_code=422, detail=INSUFFICIENT_BALANCE_ERROR
            ) from e
        if e.code == CARD_NOT_ACTIVE_CODE:
            raise HTTPException(status_code=422, detail=CARD_NOT_ACTIVE_ERROR) from e
        if e.code == IDEMPOTENCY_KEY_REUSED_CODE:
            raise HTTPException(
                status_code=409, detail=IDEMPOTENCY_KEY_REUSED_ERROR
            ) from e
        raise HTTPException(status_code=500, detail=PAYMENT_ERROR) from e
