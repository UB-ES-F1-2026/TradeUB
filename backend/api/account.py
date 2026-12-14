from datetime import UTC, date, datetime, time
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, Field
from supabase import Client, PostgrestAPIError

from core.cash_movements import (
    BUY,
    CARD_PAYMENT,
    DEPOSIT,
    INSUFFICIENT_BALANCE_CODE,
    SELL,
    WITHDRAWAL,
    get_account_balance,
    process_cash_movement,
)
from core.iban import mask_iban
from core.orders import format_units, pending_reservations, units_text
from core.profiles import IBAN_COLUMN, get_own_profile
from core.realized_pnl import calculate_realized_pnl

from .deps import (
    get_admin_client,
    get_user_client,
    require_pin,
    require_verified_user,
)

router = APIRouter()

REALIZED_PNL_ERROR = "No s'ha pogut recuperar el guany o la pèrdua realitzat"
PORTFOLIO_HISTORY_ERROR = "No s'ha pogut recuperar l'historial de la cartera"
PORTFOLIO_HISTORY_PAGE_SIZE = 1000


@router.get("/realized-pnl")
def get_realized_pnl(
    user=Depends(require_verified_user),
    db: Client = Depends(get_user_client),
):
    """Retorna la suma dels resultats arrodonits de les vendes executades."""
    try:
        rows = (
            db.table("orders")
            .select("total, avg_price_at_execution, units")
            .eq("user_id", user["sub"])
            .eq("side", "venda")
            .eq("status", "executada")
            .execute()
        ).data
    except PostgrestAPIError as e:
        raise HTTPException(status_code=500, detail=REALIZED_PNL_ERROR) from e

    total = Decimal("0.00")
    for row in rows:
        if row.get("avg_price_at_execution") is None:
            continue
        total += calculate_realized_pnl(
            row["total"], row["avg_price_at_execution"], row["units"]
        )
    return {"realized_pnl": f"{total:.2f}", "sales": len(rows)}


@router.get("/portfolio-history", dependencies=[Depends(require_verified_user)])
def get_portfolio_history(
    response: Response,
    range: Literal["1D", "1S", "1M", "1A"] = Query(default="1D"),
    db: Client = Depends(get_user_client),
):
    """Retorna el valor de mercat històric de les posicions (US8.6)."""
    response.headers["Cache-Control"] = "no-store"
    points = []
    offset = 0
    try:
        while True:
            result = (
                db.rpc("portfolio_history", {"p_range": range})
                .order("at")
                .range(offset, offset + PORTFOLIO_HISTORY_PAGE_SIZE - 1)
                .execute()
            )
            page = result.data or []
            points.extend(page)
            if len(page) < PORTFOLIO_HISTORY_PAGE_SIZE:
                break
            offset += len(page)
    except PostgrestAPIError as e:
        raise HTTPException(status_code=500, detail=PORTFOLIO_HISTORY_ERROR) from e

    return {
        "points": [
            {"at": point["at"], "value": f"{Decimal(str(point['value'])):.2f}"}
            for point in points
        ]
    }


@router.get("/balance")
def get_balance(
    user=Depends(require_verified_user),
    db: Client = Depends(get_user_client),
):
    """Retorna el saldo simulat del compte virtual de l'usuari verificat (US2.4).

    Amb el saldo reservat per les compres pendents i el disponible (US6.6).

    Returns:
        ``balance``, ``currency``, ``updated_at``, ``reserved`` i
        ``available`` (``balance`` − ``reserved``).

    Raises:
        HTTPException: 403 si l'usuari no està verificat, 404 si no té compte
            i 500 si no es pot llegir el saldo o les reserves.
    """
    try:
        response = (
            db.table("accounts")
            .select("balance, currency, updated_at")
            .eq("user_id", user["sub"])
            .execute()
        )
        if not response.data:
            raise HTTPException(status_code=404, detail="Compte no trobat")
        reserved, _ = pending_reservations(db, user["sub"])
    except PostgrestAPIError as e:
        raise HTTPException(
            status_code=500, detail="No s'ha pogut recuperar el saldo"
        ) from e
    account = response.data[0]
    return {
        **account,
        "reserved": reserved,
        "available": Decimal(str(account["balance"])) - reserved,
    }


@router.get("/positions")
def list_positions(
    user=Depends(require_verified_user),
    db: Client = Depends(get_user_client),
    admin: Client = Depends(get_admin_client),
):
    """Posicions de l'usuari verificat amb les dades i el preu de l'actiu (US6.2, US8.2).

    La pantalla de venda en fa servir ``asset_id``, ``units`` i
    ``available_units``, i la Cartera la
    resta. Les posicions es filtren pel ``sub`` del token, i la RLS de
    ``positions`` tampoc deixa llegir les d'un altre usuari. El preu surt de
    ``asset_quotes``, la mateixa vista que la cerca, i només la pot llegir
    ``service_role``: per això és una segona consulta amb el client
    d'administració.

    Returns:
        Llista de ``{"asset_id", "units", "available_units", "avg_price",
        "name", "ticker", "type", "price"}``. Les unitats són text amb fins a 8
        decimals i sense zeros sobrants ("3", "0.0125"), perquè un float JSON
        no les arrodoneixi (US14.1). ``available_units`` són les unitats
        lliures, sense les de les vendes pendents (US6.6). ``avg_price`` i
        ``price`` també són text, perquè els imports no passin per float. Sense
        posicions, llista buida.

    Raises:
        HTTPException: 403 si l'usuari no està verificat i 500 si no es poden
            llegir les posicions o la cotització dels actius.
    """
    try:
        positions = (
            db.table("positions")
            .select("asset_id, units, avg_price")
            .eq("user_id", user["sub"])
            .execute()
        ).data
        quotes = (
            (
                admin.table("asset_quotes")
                .select("id, name, ticker, type, price")
                .in_("id", [row["asset_id"] for row in positions])
                .execute()
            ).data
            if positions
            else []
        )
        _, pending_units = (
            pending_reservations(db, user["sub"]) if positions else (None, {})
        )
    except PostgrestAPIError as e:
        raise HTTPException(
            status_code=500, detail="No s'han pogut recuperar les posicions"
        ) from e

    quotes_by_id = {quote["id"]: quote for quote in quotes}
    result = []
    for row in positions:
        quote = quotes_by_id.get(row["asset_id"])
        if quote is None:
            # positions.asset_id té FK a assets: només passa si la vista falla
            raise HTTPException(
                status_code=500, detail="No s'han pogut recuperar les posicions"
            )
        # PostgREST retorna el numeric com a número o com a text ("3.00000000")
        units = Decimal(str(row["units"]))
        result.append(
            {
                "asset_id": row["asset_id"],
                "units": units_text(units),
                "available_units": units_text(
                    units - pending_units.get(row["asset_id"], 0)
                ),
                "avg_price": str(Decimal(str(row["avg_price"]))),
                "name": quote["name"],
                "ticker": quote["ticker"],
                "type": quote["type"],
                "price": str(Decimal(str(quote["price"]))),
            }
        )
    return result


# Límits de cada ingrés (US3.2)
MIN_DEPOSIT = Decimal(1)
MAX_DEPOSIT = Decimal(10000)
MIN_DEPOSIT_ERROR = "L'import mínim d'ingrés és d'1 €."
MAX_DEPOSIT_ERROR = "L'import màxim per operació és de 10.000 €."
DEPOSIT_ERROR = "No s'ha pogut processar el dipòsit. El teu saldo no ha canviat."


class Deposit(BaseModel):
    """Import de l'ingrés, en euros i amb dos decimals com a màxim.

    Més decimals, un valor que no sigui un número, infinit o NaN retornen el
    422 de Pydantic: el formulari no deixa escriure'ls. El mínim i el màxim es
    comproven a l'endpoint per retornar el missatge exacte.
    """

    amount: Decimal = Field(decimal_places=2)


@router.post("/deposits", status_code=status.HTTP_201_CREATED)
def create_deposit(
    data: Deposit,
    user=Depends(require_verified_user),
    admin: Client = Depends(get_admin_client),
):
    """Ingressa diners ficticis al compte de l'usuari verificat (US3.2).

    El saldo i el moviment s'actualitzen alhora amb ``process_cash_movement``.
    L'ingrés no demana PIN.

    Returns:
        ``{"balance": ...}`` amb el saldo després de l'ingrés.

    Raises:
        HTTPException: 422 si l'import no és vàlid o està fora dels límits,
            403 si l'usuari no està verificat i 500 si la base de dades no
            l'ha pogut processar (el saldo no canvia).
    """
    if data.amount < MIN_DEPOSIT:
        raise HTTPException(status_code=422, detail=MIN_DEPOSIT_ERROR)
    if data.amount > MAX_DEPOSIT:
        raise HTTPException(status_code=422, detail=MAX_DEPOSIT_ERROR)

    try:
        balance = process_cash_movement(admin, user["sub"], DEPOSIT, data.amount)
    except PostgrestAPIError as e:
        raise HTTPException(status_code=500, detail=DEPOSIT_ERROR) from e
    return {"balance": balance}


# Errors de la retirada (US3.3)
MIN_WITHDRAWAL = Decimal(1)
MIN_WITHDRAWAL_ERROR = "L'import mínim de retirada és d'1 €."
NO_IBAN_ERROR = "Cal vincular un IBAN per retirar diners."
INSUFFICIENT_BALANCE_ERROR = (
    "Saldo insuficient. Et falten {missing} € per completar l'operació"
)
WITHDRAWAL_ERROR = "No s'ha pogut processar la retirada. El teu saldo no ha canviat."


def format_euros(amount: Decimal) -> str:
    """Import amb el format català: punt de milers i coma decimal (1.234,50)."""
    return f"{amount:,.2f}".replace(",", " ").replace(".", ",").replace(" ", ".")


class Withdrawal(BaseModel):
    """Import de la retirada, en euros i amb dos decimals com a màxim.

    Igual que a l'ingrés, més decimals o un valor que no sigui un número
    retornen el 422 de Pydantic, i el mínim es comprova a l'endpoint per
    retornar el missatge exacte. No hi ha màxim: el límit és el saldo.
    """

    amount: Decimal = Field(decimal_places=2)


@router.post("/withdrawals", status_code=status.HTTP_201_CREATED)
def create_withdrawal(
    data: Withdrawal,
    user=Depends(require_pin),
    admin: Client = Depends(get_admin_client),
):
    """Retira diners ficticis cap a l'IBAN vinculat de l'usuari (US3.3).

    Demana el PIN a la capçalera ``X-PIN`` (``require_pin``, que ja exigeix
    l'usuari verificat). El saldo es comprova dins de ``process_cash_movement``,
    amb la fila del compte bloquejada, perquè dues retirades seguides no el
    deixin negatiu. El moviment desa l'IBAN emmascarat del moment.

    Returns:
        ``{"balance": ...}`` amb el saldo després de la retirada.

    Raises:
        HTTPException: 422 si l'import no és vàlid o és inferior al mínim,
            l'usuari no té IBAN vinculat o no té prou saldo; 403 si no està
            verificat o el PIN falta o és incorrecte; i 500 si la base de
            dades no l'ha pogut processar (el saldo no canvia).
    """
    if data.amount < MIN_WITHDRAWAL:
        raise HTTPException(status_code=422, detail=MIN_WITHDRAWAL_ERROR)

    try:
        iban = get_own_profile(admin, user["sub"]).get(IBAN_COLUMN)
    except PostgrestAPIError as e:
        raise HTTPException(status_code=500, detail=WITHDRAWAL_ERROR) from e
    if not iban:
        # El formulari no hi deixa arribar, però el backend ho comprova igualment
        raise HTTPException(status_code=422, detail=NO_IBAN_ERROR)

    try:
        balance = process_cash_movement(
            admin, user["sub"], WITHDRAWAL, -data.amount, mask_iban(iban)
        )
    except PostgrestAPIError as e:
        if e.code != INSUFFICIENT_BALANCE_CODE:
            raise HTTPException(status_code=500, detail=WITHDRAWAL_ERROR) from e
        raise HTTPException(
            status_code=422, detail=_insufficient_balance_message(admin, user, data)
        ) from e
    return {"balance": balance}


def _insufficient_balance_message(admin: Client, user: dict, data: Withdrawal) -> str:
    """Missatge de saldo insuficient amb l'import que falta.

    La funció ja ha rebutjat la retirada; el saldo es torna a llegir només per
    calcular quant falta. Es compara amb el saldo disponible, sense les
    reserves de les compres pendents (US6.6), que és el que comprova la
    funció. Si entremig ha entrat un ingrés i ja no faltaria res, es mostra el
    mínim (0,01 €) en lloc d'un import negatiu.

    Raises:
        HTTPException: 500 si no es pot llegir el saldo o les reserves.
    """
    try:
        current = get_account_balance(admin, user["sub"])
        if current is None:
            raise HTTPException(status_code=500, detail=WITHDRAWAL_ERROR)
        reserved, _ = pending_reservations(admin, user["sub"])
    except PostgrestAPIError as e:
        raise HTTPException(status_code=500, detail=WITHDRAWAL_ERROR) from e
    missing = max(data.amount - (current - reserved), Decimal("0.01"))
    return INSUFFICIENT_BALANCE_ERROR.format(missing=format_euros(missing))


MOVEMENTS_PAGE_SIZE = 20
# Vista de supabase/migrations/20261201140000_pending_orders.sql: els moviments
# amb la seva ordre (US6.5) i les ordres que encara no tenen moviment, pendents
# o rebutjades (US6.6)
MOVEMENTS_VIEW = "account_history"
MOVEMENTS_COLUMNS = "id, created_at, type, amount, balance_after, iban_masked, order_id, asset_id, status, units, ticker"


def movement_concept(row: dict) -> str:
    """Concepte de l'historial (US3.5), generat al servidor i no desat.

    La retirada mostra l'IBAN emmascarat que #116 desa al moviment, perquè el
    concepte no canviï si l'usuari canvia d'IBAN més endavant. La compra i la
    venda amb ordre (US6.5), també les pendents i les rebutjades (US6.6),
    mostren les unitats i el ticker de l'actiu; les anteriors a US6.5 no tenen
    ordre i mantenen el concepte genèric.
    """
    if row["type"] == DEPOSIT:
        return "Ingrés de diners"
    if row["type"] == WITHDRAWAL:
        iban = row.get("iban_masked")
        return f"Retirada a ES•• {iban[-4:]}" if iban else "Retirada de diners"
    if row["type"] in (BUY, SELL):
        label = "Compra" if row["type"] == BUY else "Venda"
        if row.get("order_id") and row.get("ticker"):
            return f"{label} de {format_units(row['units'])} {row['ticker']}"
        return f"{label} d'actius"
    if row["type"] == CARD_PAYMENT:
        return "Pagament amb targeta"
    return "Moviment d'efectiu"


@router.get("/movements")
def list_movements(
    date_from: date | None = Query(None, alias="from"),
    date_to: date | None = Query(None, alias="to"),
    movement_type: Literal["ingres", "retirada", "compra", "venda", "targeta"]
    | None = Query(None, alias="type"),
    asset_id: int | None = Query(None, gt=0),
    movement_status: Literal["executada", "pendent", "cancellada", "rebutjada"]
    | None = Query(None, alias="status"),
    limit: int = Query(MOVEMENTS_PAGE_SIZE, ge=1, le=100),
    offset: int = Query(0, ge=0),
    user=Depends(require_verified_user),
    db: Client = Depends(get_user_client),
):
    """Historial de moviments d'efectiu de l'usuari verificat (US3.5).

    Inclou les ordres que encara no tenen moviment (US6.6): primer les
    pendents i després la resta, del més nou al més antic. ``from`` i ``to``
    són dates incloses i es poden combinar amb ``type``, i s'apliquen també a
    les ordres.

    Returns:
        ``{"movements": [...], "has_more": bool}``. Cada moviment té
        ``id``, ``created_at``, ``concept``, ``amount``, ``type``,
        ``balance_after``, ``order_id`` (null si no és d'una compra o venda
        amb ordre) i ``status`` ('executada', 'pendent' o 'rebutjada'). Una
        ordre pendent o rebutjada té ``balance_after`` null i, com a
        ``amount``, el total estimat.

    Raises:
        HTTPException: 422 si ``from`` és posterior a ``to``, 403 si l'usuari
            no està verificat i 500 si no es pot llegir l'historial.
    """
    if date_from and date_to and date_from > date_to:
        raise HTTPException(
            status_code=422,
            detail="La data d'inici no pot ser posterior a la data de fi.",
        )

    # Una sola consulta a la vista, que ja porta l'ordre i el ticker de cada
    # fila. Amb el client de l'usuari: la vista aplica el RLS de cada taula.
    query = (
        db.table(MOVEMENTS_VIEW).select(MOVEMENTS_COLUMNS).eq("user_id", user["sub"])
    )
    # shortcut: les dates es tallen a mitjanit UTC, no a l'hora de Madrid;
    # un moviment entre les 00:00 i la 01:00/02:00 local cau al dia anterior.
    if date_from:
        query = query.gte(
            "created_at", datetime.combine(date_from, time(tzinfo=UTC)).isoformat()
        )
    if date_to:
        # time.max i no el dia següent: amb 9999-12-31 sumar un dia desborda
        end_of_day = datetime.combine(date_to, time.max, tzinfo=UTC)
        query = query.lte("created_at", end_of_day.isoformat())
    if movement_type:
        query = query.eq("type", movement_type)
    if asset_id:
        query = query.eq("asset_id", asset_id)
    if movement_status:
        query = query.in_("type", [BUY, SELL]).eq("status", movement_status)

    try:
        # Es demana una fila de més per saber si hi ha pàgina següent.
        response = (
            # Les pendents primer (US6.6), després per data
            query.order("is_pending", desc=True)
            .order("created_at", desc=True)
            # Desempat perquè dues files amb la mateixa data no canviïn de pàgina
            .order("id", desc=True)
            .range(offset, offset + limit)
            .execute()
        )
    except PostgrestAPIError as e:
        raise HTTPException(
            status_code=500, detail="No s'ha pogut recuperar l'historial"
        ) from e

    rows = response.data
    return {
        "movements": [
            {
                "id": row["id"],
                "created_at": row["created_at"],
                "concept": movement_concept(row),
                "amount": row["amount"],
                "type": row["type"],
                "balance_after": row["balance_after"],
                "order_id": row.get("order_id"),
                "status": row.get("status"),
            }
            for row in rows[:limit]
        ],
        "has_more": len(rows) > limit,
    }
