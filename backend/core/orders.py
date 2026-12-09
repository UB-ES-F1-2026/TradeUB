"""Ordres de compra i venda d'actius simulats (US6.1, US6.2, US6.5, US6.6, US14.1).

La compra i la venda es fan amb les funcions de Postgres ``buy_asset`` i
``sell_asset``. Les van crear supabase/migrations/20261121130000_buy_asset.sql
i supabase/migrations/20261123120000_sell_asset.sql, i la versió vigent és a
supabase/migrations/20261203120000_fractional_orders.sql. Reben les unitats
(fins a 8 decimals) o un import en euros. Amb el mercat obert,
calculen l'import i la comissió amb el preu del motor, registren el moviment
d'efectiu, actualitzen la posició i desen l'ordre executada a ``orders`` en
una sola transacció. Amb el mercat tancat, desen una ordre pendent que
reserva el total estimat (compra) o les unitats (venda). Si fallen, no es desa
cap canvi.
"""

from decimal import Decimal

from supabase import Client

# Codis d'error que llancen buy_asset i sell_asset (o process_cash_movement
# des d'elles)
INVALID_UNITS_CODE = "22023"
INSUFFICIENT_BALANCE_CODE = "P0003"
ASSET_NOT_FOUND_CODE = "P0004"
INSUFFICIENT_UNITS_CODE = "P0005"
# L'ordre no arriba a l'import mínim d'1 € o no cobreix la comissió (US14.1)
MIN_AMOUNT_CODE = "P0009"
# La clau d'idempotència ja és d'una altra operació (US6.6)
IDEMPOTENCY_KEY_REUSED_CODE = "P0006"
# cancel_order (US6.7): l'ordre no existeix o és d'un altre usuari, o ja no és pendent
ORDER_NOT_FOUND_CODE = "P0007"
ORDER_NOT_PENDING_CODE = "P0008"

PENDING = "pendent"

BUY_RESULT_FIELDS = ("price", "balance", "avg_price", "cost", "commission", "total")
SELL_RESULT_FIELDS = ("price", "balance", "avg_price", "amount", "commission", "net")
# Les unitats es retornen com el text de Postgres ("0.0125", "3"): com a
# Decimal, FastAPI les escriuria com a float, i 0.00000001 sortiria 1e-08
UNITS_RESULT_FIELDS = ("order_units", "units")


def units_text(units) -> str:
    """Unitats com a text per a l'API, sense zeros sobrants ("3", "0.0125").

    PostgREST retorna el numeric com a número o com a text ("3.00000000"), i
    un número com 0.00000001 arriba a Python com el float 1e-08. Com a text,
    el frontend el pot llegir exacte (US14.1).
    """
    return f"{Decimal(str(units)).normalize():f}"


def format_units(units) -> str:
    """Unitats per a un text visible: sense zeros sobrants i amb coma decimal
    ("3", "2,5", "0,0125")."""
    return units_text(units).replace(".", ",")


def _decimal_or_none(value) -> Decimal | None:
    return None if value is None else Decimal(str(value))


def _text_or_none(value: Decimal | None) -> str | None:
    # Notació fixa: str(Decimal("0.00000001")) dona "1E-8"
    return None if value is None else f"{value:f}"


def _run_order(
    admin_client: Client,
    function: str,
    user_id: str,
    asset_id: int,
    units: Decimal | None,
    amount: Decimal | None,
    idempotency_key: str,
    fields: tuple[str, ...],
) -> dict[str, str | bool | Decimal | None]:
    response = admin_client.rpc(
        function,
        # Les unitats i l'import viatgen com a text perquè Postgres els
        # llegeixi com a numeric exacte. Un dels dos és null (US14.1).
        {
            "p_user_id": user_id,
            "p_asset_id": asset_id,
            "p_units": _text_or_none(units),
            "p_amount": _text_or_none(amount),
            "p_idempotency_key": idempotency_key,
        },
    ).execute()
    data = response.data
    # L'id de l'ordre (US6.5) és un UUID. status i replayed (US6.6) diuen si
    # l'ordre s'ha executat o ha quedat pendent, i si és una repetició. En una
    # compra pendent sense posició, avg_price arriba a null.
    return {
        "order_id": str(data["order_id"]),
        "status": data["status"],
        "replayed": bool(data["replayed"]),
        **{field: data.get(field) for field in UNITS_RESULT_FIELDS},
        **{field: _decimal_or_none(data.get(field)) for field in fields},
    }


def pending_reservations(
    client: Client, user_id: str
) -> tuple[Decimal, dict[int, Decimal]]:
    """Reserves de les ordres pendents de l'usuari (US6.6).

    Una sola consulta. La suma es fa aquí perquè PostgREST no té les
    agregacions activades; un usuari té poques ordres pendents.

    Returns:
        El total reservat per les compres pendents i, per a cada actiu, les
        unitats compromeses per les vendes pendents.

    Raises:
        PostgrestAPIError: si PostgREST rebutja la consulta.
    """
    response = (
        client.table("orders")
        .select("side, asset_id, units, reserved_amount")
        .eq("user_id", user_id)
        .eq("status", PENDING)
        .execute()
    )
    reserved = Decimal(0)
    units_by_asset: dict[int, Decimal] = {}
    for row in response.data:
        if row["side"] == "compra":
            reserved += Decimal(str(row["reserved_amount"]))
        else:
            asset_id = row["asset_id"]
            units_by_asset[asset_id] = units_by_asset.get(
                asset_id, Decimal(0)
            ) + Decimal(str(row["units"]))
    return reserved, units_by_asset


def buy_asset(
    admin_client: Client,
    user_id: str,
    asset_id: int,
    units: Decimal | None,
    amount: Decimal | None,
    idempotency_key: str,
) -> dict[str, str | bool | Decimal | None]:
    """Compra unitats d'un actiu per a l'usuari i en retorna el resultat.

    Args:
        admin_client: client de Supabase amb la clau secreta (la funció només
            la pot executar ``service_role``).
        user_id: claim ``sub`` del token validat, mai un valor de la petició.
        asset_id: identificador de l'actiu a ``assets``.
        units: unitats a comprar (fins a 8 decimals), o None si es compra per
            import.
        amount: import en euros a invertir, o None si es compra per unitats.
        idempotency_key: UUID de la capçalera Idempotency-Key.

    Returns:
        Diccionari amb l'``order_id`` de l'ordre desada, l'``status``
        ('executada' o 'pendent'), ``replayed`` (si és una repetició),
        ``order_units`` i ``units`` (les de l'ordre i les de la posició) com a
        text, i el ``price``, ``balance``, ``avg_price``, ``cost``,
        ``commission`` i ``total`` com a ``Decimal``. En una pendent, els
        imports són els estimats i ``avg_price`` pot ser None.

    Raises:
        PostgrestAPIError: si la funció rebutja la compra o falla la base de
            dades. En aquest cas no es desa cap canvi.
    """
    return _run_order(
        admin_client,
        "buy_asset",
        user_id,
        asset_id,
        units,
        amount,
        idempotency_key,
        BUY_RESULT_FIELDS,
    )


def sell_asset(
    admin_client: Client,
    user_id: str,
    asset_id: int,
    units: Decimal | None,
    amount: Decimal | None,
    idempotency_key: str,
) -> dict[str, str | bool | Decimal | None]:
    """Ven unitats d'una posició de l'usuari i en retorna el resultat.

    Args:
        admin_client: client de Supabase amb la clau secreta (la funció només
            la pot executar ``service_role``).
        user_id: claim ``sub`` del token validat, mai un valor de la petició.
        asset_id: identificador de l'actiu a ``assets``.
        units: unitats a vendre (fins a 8 decimals), o None si es ven per
            import.
        amount: import brut en euros a vendre, o None si es ven per unitats.
        idempotency_key: UUID de la capçalera Idempotency-Key.

    Returns:
        Diccionari amb l'``order_id`` de l'ordre desada, l'``status``,
        ``replayed``, ``order_units`` (les venudes) i ``units`` (les lliures
        que queden, "0" si s'ha venut tot) com a text, i el ``price``,
        ``balance``, ``avg_price``, ``amount``, ``commission`` i ``net`` com
        a ``Decimal``. En una pendent, els imports són els estimats.

    Raises:
        PostgrestAPIError: si la funció rebutja la venda (per exemple amb
            ``INSUFFICIENT_UNITS_CODE`` o ``MIN_AMOUNT_CODE``) o falla la base
            de dades. En aquest cas no es desa cap canvi.
    """
    return _run_order(
        admin_client,
        "sell_asset",
        user_id,
        asset_id,
        units,
        amount,
        idempotency_key,
        SELL_RESULT_FIELDS,
    )


def execute_due_orders(admin_client: Client, user_id: str) -> int:
    """Executa les ordres pendents de l'usuari que ja han tingut l'obertura (#203).

    pg_cron ho fa cada minut per a tothom; el backend ho crida abans de
    cancel·lar perquè no es pugui cancel·lar una ordre que ja s'hauria d'haver
    executat i que pg_cron encara no ha processat.

    Returns:
        Quantes ordres s'han executat o rebutjat.

    Raises:
        PostgrestAPIError: si la funció falla.
    """
    response = admin_client.rpc("execute_due_orders", {"p_user_id": user_id}).execute()
    return response.data


def cancel_order(admin_client: Client, user_id: str, order_id: str) -> dict[str, str]:
    """Cancel·la una ordre pendent de l'usuari (US6.7) amb la funció cancel_order.

    La reserva del saldo o de les unitats s'allibera sola, perquè només compten
    les ordres pendents.

    Args:
        admin_client: client de Supabase amb la clau secreta.
        user_id: claim ``sub`` del token validat, mai un valor de la petició.
        order_id: id de l'ordre.

    Returns:
        ``{"order_id", "status"}``, amb l'estat 'cancellada'.

    Raises:
        PostgrestAPIError: amb ``ORDER_NOT_FOUND_CODE`` si l'ordre no existeix
            o és d'un altre usuari, ``ORDER_NOT_PENDING_CODE`` si ja no és
            pendent, o si falla la base de dades.
    """
    response = admin_client.rpc(
        "cancel_order", {"p_user_id": user_id, "p_order_id": order_id}
    ).execute()
    return {
        "order_id": str(response.data["order_id"]),
        "status": response.data["status"],
    }
