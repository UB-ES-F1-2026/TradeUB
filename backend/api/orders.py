from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel, Field, model_validator
from supabase import Client, PostgrestAPIError

from core.orders import (
    ASSET_NOT_FOUND_CODE,
    IDEMPOTENCY_KEY_REUSED_CODE,
    INSUFFICIENT_BALANCE_CODE,
    INSUFFICIENT_UNITS_CODE,
    INVALID_UNITS_CODE,
    MIN_AMOUNT_CODE,
    ORDER_NOT_FOUND_CODE,
    ORDER_NOT_PENDING_CODE,
    buy_asset,
    cancel_order,
    execute_due_orders,
    sell_asset,
    units_text,
)
from core.realized_pnl import calculate_realized_pnl

from .deps import (
    get_admin_client,
    get_user_client,
    require_pin,
    require_verified_user,
)

router = APIRouter()

INSUFFICIENT_BALANCE_ERROR = "No tens saldo suficient per fer aquesta compra."
ASSET_NOT_FOUND_ERROR = "Actiu no trobat"
INVALID_UNITS_ERROR = "Les unitats han de ser un nombre positiu."
# US14.1 (#217): fraccions i ordres per import
UNITS_DECIMALS_ERROR = "Les unitats admeten 8 decimals com a màxim."
MIN_AMOUNT_ERROR = "L'import mínim és d'1 €."
AMOUNT_DECIMALS_ERROR = "L'import admet 2 decimals com a màxim."
BUY_ERROR = "No s'ha pogut processar la compra. El teu saldo no ha canviat."
INSUFFICIENT_UNITS_ERROR = "No tens prou unitats d'aquest actiu per vendre."
SELL_ERROR = "No s'ha pogut processar la venda. El teu saldo no ha canviat."
ORDER_NOT_FOUND_ERROR = "Operació no trobada"
ORDER_ERROR = "No s'ha pogut recuperar l'operació"
IDEMPOTENCY_KEY_ERROR = "Falta la clau d'idempotència de l'operació."
IDEMPOTENCY_KEY_REUSED_ERROR = (
    "Aquesta clau ja s'ha fet servir per a una altra operació."
)
ORDER_NOT_CANCELLABLE_ERROR = "Aquesta ordre ja no es pot cancel·lar."
CANCEL_ERROR = "No s'ha pogut cancel·lar l'ordre. Torna-ho a provar."
ORDER_ASSETS_ERROR = "No s'han pogut recuperar els actius de les ordres"

# Capçalera amb un UUID per operació (US6.6). El frontend el genera en confirmar
# i el repeteix si torna a enviar la mateixa operació: així no es compra ni es
# ven dues vegades.
IDEMPOTENCY_HEADER = "Idempotency-Key"


@router.get("/assets")
def list_order_assets(
    user=Depends(require_verified_user),
    db: Client = Depends(get_user_client),
):
    """Retorna els actius de les ordres de l'usuari, sense repetir-los."""
    try:
        response = (
            db.table("orders")
            .select("asset_id, assets(id, ticker, name)")
            .eq("user_id", user["sub"])
            .execute()
        )
    except PostgrestAPIError as e:
        raise HTTPException(status_code=500, detail=ORDER_ASSETS_ERROR) from e

    assets_by_id = {
        row["assets"]["id"]: row["assets"] for row in response.data if row.get("assets")
    }
    return sorted(
        (
            {
                "asset_id": asset["id"],
                "ticker": asset["ticker"],
                "name": asset["name"],
            }
            for asset in assets_by_id.values()
        ),
        key=lambda asset: asset["name"].casefold(),
    )


def require_idempotency_key(
    key: str | None = Header(default=None, alias=IDEMPOTENCY_HEADER),
    _user: dict = Depends(require_verified_user),
) -> str:
    """Exigeix un UUID a la capçalera ``Idempotency-Key``.

    Es llegeix com a text i es valida aquí, i no amb el tipus ``UUID`` de
    FastAPI, per retornar un 400 amb un missatge en català. Depèn de
    ``require_verified_user`` perquè l'ordre dels errors sigui 401 (sense
    sessió), 403 (no verificat), 400 (sense clau) i, després, el PIN: una
    petició sense clau no gasta cap intent del PIN. FastAPI reutilitza el
    resultat de la dependència, així que el perfil només es llegeix una vegada.

    Raises:
        HTTPException: 400 si falta la capçalera o no és un UUID.
    """
    try:
        return str(UUID(key))
    except (TypeError, ValueError) as e:
        raise HTTPException(status_code=400, detail=IDEMPOTENCY_KEY_ERROR) from e


MIN_AMOUNT = Decimal(1)
MAX_UNITS_DECIMALS = 8
MAX_AMOUNT_DECIMALS = 2


def _decimals(value: Decimal) -> int:
    """Decimals significatius: 2 per a "1.25", 0 per a "1.000" o "100"."""
    return max(-value.normalize().as_tuple().exponent, 0)


class OrderRequest(BaseModel):
    """Actiu i mida d'una compra o una venda (US14.1).

    La mida són les ``units`` (fins a 8 decimals) o bé l'``amount`` en euros
    (fins a 2 decimals), mai tots dos. Tots dos són ``Decimal``: el frontend
    els envia com a text perquè no passin per un float. Si arriben tots dos o
    cap, és un error del client i es retorna el 422 de Pydantic. Els límits
    es comproven a ``check_order_size``, amb els missatges en català.
    """

    asset_id: int = Field(gt=0)
    units: Decimal | None = None
    amount: Decimal | None = None

    @model_validator(mode="after")
    def units_or_amount(self):
        if (self.units is None) == (self.amount is None):
            raise ValueError("Cal indicar les unitats o l'import, però no tots dos.")
        return self


def check_order_size(data: OrderRequest) -> None:
    """Comprova les unitats o l'import abans de cridar la base de dades.

    El mínim d'1 € en mode Unitats depèn del preu, que només coneix Postgres:
    allà es comprova (P0009), i aquí només l'import demanat.

    Raises:
        HTTPException: 422 amb el missatge de l'error.
    """
    if data.units is not None:
        if data.units <= 0:
            raise HTTPException(status_code=422, detail=INVALID_UNITS_ERROR)
        if _decimals(data.units) > MAX_UNITS_DECIMALS:
            raise HTTPException(status_code=422, detail=UNITS_DECIMALS_ERROR)
    else:
        if data.amount < MIN_AMOUNT:
            raise HTTPException(status_code=422, detail=MIN_AMOUNT_ERROR)
        if _decimals(data.amount) > MAX_AMOUNT_DECIMALS:
            raise HTTPException(status_code=422, detail=AMOUNT_DECIMALS_ERROR)


class BuyOrder(OrderRequest):
    """Actiu i unitats o import de la compra."""


@router.post("/buy", status_code=status.HTTP_201_CREATED)
def create_buy_order(
    data: BuyOrder,
    # Abans que el PIN: una petició sense clau no gasta cap intent
    idempotency_key: str = Depends(require_idempotency_key),
    user=Depends(require_pin),
    admin: Client = Depends(get_admin_client),
):
    """Compra unitats d'un actiu simulat (US6.1), o per import (US14.1).

    Demana el PIN, que ja inclou la comprovació d'usuari verificat. Amb un
    ``amount``, les unitats són trunc(import / preu, 8) amb el preu del
    servidor, i el cost pot quedar un cèntim per sota de l'import. El cost,
    la comissió (el mínim entre l'1% del cost i 1 €), el moviment de compra i
    la posició es calculen i es desen alhora amb ``buy_asset``. Amb el mercat
    tancat, l'ordre queda pendent i reserva el total estimat del saldo
    disponible (US6.6). Una petició amb una clau ja feta servir torna la
    mateixa ordre, també amb 201 i ``replayed`` cert.

    Returns:
        L'``order_id`` de l'ordre, l'``status`` ('executada' o 'pendent'),
        ``replayed``, el ``price`` aplicat i ``order_units`` (les unitats
        comprades); ``balance``, ``units`` (les de la posició) i ``avg_price``
        després de la compra, i el ``cost``, la ``commission`` i el ``total``
        cobrat. Les unitats són text ("0.0125"), perquè un float JSON les
        podria escriure com a 1e-08. En una pendent, els imports són els
        estimats.

    Raises:
        HTTPException: 400 si falta la clau d'idempotència, 403 si falta el
            PIN o l'usuari no està verificat, 404 si l'actiu no existeix, 409
            si la clau és d'una altra operació, 422 si les unitats o l'import
            no són vàlids, si la compra no arriba a 1 € o si no hi ha saldo
            disponible, i 500 si la base de dades no l'ha pogut processar (no
            es desa cap canvi).
    """
    check_order_size(data)
    try:
        return buy_asset(
            admin, user["sub"], data.asset_id, data.units, data.amount, idempotency_key
        )
    except PostgrestAPIError as e:
        if e.code == INSUFFICIENT_BALANCE_CODE:
            raise HTTPException(
                status_code=422, detail=INSUFFICIENT_BALANCE_ERROR
            ) from e
        if e.code == ASSET_NOT_FOUND_CODE:
            raise HTTPException(status_code=404, detail=ASSET_NOT_FOUND_ERROR) from e
        if e.code == INVALID_UNITS_CODE:
            raise HTTPException(status_code=422, detail=INVALID_UNITS_ERROR) from e
        if e.code == MIN_AMOUNT_CODE:
            raise HTTPException(status_code=422, detail=MIN_AMOUNT_ERROR) from e
        if e.code == IDEMPOTENCY_KEY_REUSED_CODE:
            raise HTTPException(
                status_code=409, detail=IDEMPOTENCY_KEY_REUSED_ERROR
            ) from e
        raise HTTPException(status_code=500, detail=BUY_ERROR) from e


class SellOrder(OrderRequest):
    """Actiu i unitats o import de la venda."""


@router.post("/sell", status_code=status.HTTP_201_CREATED)
def create_sell_order(
    data: SellOrder,
    # Abans que el PIN: una petició sense clau no gasta cap intent
    idempotency_key: str = Depends(require_idempotency_key),
    user=Depends(require_pin),
    admin: Client = Depends(get_admin_client),
):
    """Ven unitats d'una posició (US6.2), o per import (US14.1).

    Demana el PIN, que ja inclou la comprovació d'usuari verificat. L'import,
    la comissió (el mínim entre l'1% de l'import i 1 €), el moviment de venda
    i la posició es calculen i es desen alhora amb ``sell_asset``. Si es venen
    totes les unitats, la posició s'esborra. Només es poden vendre les unitats
    lliures: amb el mercat tancat, l'ordre queda pendent i les reserva (US6.6).
    Una petició amb una clau ja feta servir torna la mateixa ordre. La venda
    ha de ser d'1 € com a mínim, llevat que es venguin totes les unitats
    lliures ("Ven-ho tot"); aleshores només cal que l'import cobreixi la
    comissió.

    Returns:
        L'``order_id`` de l'ordre, l'``status``, ``replayed``, el ``price``
        aplicat i ``order_units`` (les unitats venudes); ``balance``, ``units``
        (les lliures que queden, "0" si s'ha venut tot) i ``avg_price``
        després de la venda, i l'``amount`` brut, la ``commission`` i l'import
        ``net`` ingressat. Les unitats són text. En una pendent, els imports
        són els estimats.

    Raises:
        HTTPException: 400 si falta la clau d'idempotència, 403 si falta el
            PIN o l'usuari no està verificat, 404 si l'actiu no existeix, 409
            si la clau és d'una altra operació, 422 si les unitats o l'import
            no són vàlids, si la venda no arriba al mínim o si l'usuari no té
            prou unitats lliures, i 500 si la base de dades no l'ha pogut
            processar (no es desa cap canvi).
    """
    check_order_size(data)
    try:
        return sell_asset(
            admin, user["sub"], data.asset_id, data.units, data.amount, idempotency_key
        )
    except PostgrestAPIError as e:
        if e.code == INSUFFICIENT_UNITS_CODE:
            raise HTTPException(status_code=422, detail=INSUFFICIENT_UNITS_ERROR) from e
        if e.code == ASSET_NOT_FOUND_CODE:
            raise HTTPException(status_code=404, detail=ASSET_NOT_FOUND_ERROR) from e
        if e.code == INVALID_UNITS_CODE:
            raise HTTPException(status_code=422, detail=INVALID_UNITS_ERROR) from e
        if e.code == MIN_AMOUNT_CODE:
            raise HTTPException(status_code=422, detail=MIN_AMOUNT_ERROR) from e
        if e.code == IDEMPOTENCY_KEY_REUSED_CODE:
            raise HTTPException(
                status_code=409, detail=IDEMPOTENCY_KEY_REUSED_ERROR
            ) from e
        raise HTTPException(status_code=500, detail=SELL_ERROR) from e


# Columnes del detall: l'actiu i el saldo posterior arriben amb embeds de
# PostgREST per les FK asset_id i cash_movement_id, en una sola consulta.
ORDER_DETAIL_COLUMNS = (
    "id, side, status, units, price, amount, commission, total, "
    "avg_price_at_execution, created_at, executed_at, estimated_price, "
    "estimated_total, rejection_reason, assets(id, name, ticker), "
    "cash_movements(balance_after)"
)


@router.get("/{order_id}")
def get_order(
    order_id: UUID,
    user=Depends(require_verified_user),
    db: Client = Depends(get_user_client),
):
    """Detall d'una compra o venda de l'usuari verificat (US6.5).

    Es llegeix amb el client de l'usuari perquè s'apliqui la RLS d'``orders``
    i, a més, es filtra pel ``sub`` del token. Tot surt de la fila desada: no
    es recalcula res amb el preu actual de l'actiu. Una ordre pendent o
    rebutjada (US6.6) té ``price``, els imports, ``executed_at`` i
    ``balance_after`` a null, i porta els estimats del moment de crear-la.

    Returns:
        ``id``, ``side``, ``status``, ``asset`` (``id``, ``name``, ``ticker``),
        ``units`` (text sense zeros sobrants, US14.1), ``price``,
        ``amount``, ``commission``, ``total``, ``created_at``,
        ``executed_at``, ``balance_after`` (el saldo després del moviment de
        l'ordre), ``estimated_price``, ``estimated_total`` i
        ``rejection_reason``.

    Raises:
        HTTPException: 422 si l'id no és un UUID, 403 si l'usuari no està
            verificat, 404 si l'ordre no existeix o és d'un altre usuari i 500
            si no es pot llegir.
    """
    try:
        response = (
            db.table("orders")
            .select(ORDER_DETAIL_COLUMNS)
            .eq("id", str(order_id))
            .eq("user_id", user["sub"])
            .execute()
        )
    except PostgrestAPIError as e:
        raise HTTPException(status_code=500, detail=ORDER_ERROR) from e
    if not response.data:
        raise HTTPException(status_code=404, detail=ORDER_NOT_FOUND_ERROR)

    row = response.data[0]
    movement = row.get("cash_movements") or {}
    return {
        "id": row["id"],
        "side": row["side"],
        "status": row["status"],
        "asset": row["assets"],
        "units": units_text(row["units"]),
        "price": row["price"],
        "amount": row["amount"],
        "commission": row["commission"],
        "total": row["total"],
        "realized_pnl": (
            str(
                calculate_realized_pnl(
                    row["total"], row["avg_price_at_execution"], row["units"]
                )
            )
            if row["side"] == "venda"
            and row["status"] == "executada"
            and row.get("avg_price_at_execution") is not None
            else None
        ),
        "created_at": row["created_at"],
        "executed_at": row["executed_at"],
        "balance_after": movement.get("balance_after"),
        "estimated_price": row.get("estimated_price"),
        "estimated_total": row.get("estimated_total"),
        "rejection_reason": row.get("rejection_reason"),
    }


@router.post("/{order_id}/cancel")
def cancel_pending_order(
    order_id: UUID,
    user=Depends(require_verified_user),
    admin: Client = Depends(get_admin_client),
):
    """Cancel·la una ordre pendent de l'usuari verificat (US6.7).

    Sense PIN (decisió del PO, 25/11): no mou diners, només n'allibera. Abans
    de cancel·lar s'executen les ordres de l'usuari que ja han tingut
    l'obertura (#203), perquè no es pugui cancel·lar una ordre que ja s'hauria
    d'haver executat i que pg_cron encara no ha processat. Les funcions només
    les pot executar service_role: per això el client d'administració, sempre
    amb el ``sub`` del token.

    Returns:
        ``{"order_id", "status"}``, amb l'estat 'cancellada'.

    Raises:
        HTTPException: 403 si l'usuari no està verificat, 404 si l'ordre no
            existeix o és d'un altre usuari, 409 si ja no és pendent, 422 si
            l'id no és un UUID i 500 si la base de dades no l'ha pogut
            processar.
    """
    try:
        execute_due_orders(admin, user["sub"])
        return cancel_order(admin, user["sub"], str(order_id))
    except PostgrestAPIError as e:
        if e.code == ORDER_NOT_FOUND_CODE:
            raise HTTPException(status_code=404, detail=ORDER_NOT_FOUND_ERROR) from e
        if e.code == ORDER_NOT_PENDING_CODE:
            raise HTTPException(
                status_code=409, detail=ORDER_NOT_CANCELLABLE_ERROR
            ) from e
        raise HTTPException(status_code=500, detail=CANCEL_ERROR) from e
