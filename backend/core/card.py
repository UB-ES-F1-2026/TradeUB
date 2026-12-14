"""Targeta simulada amb arrodoniment (US20.1).

El pagament es fa amb la funció de Postgres ``pay_with_card``
(supabase/migrations/20261212140000_cards.sql), que en una sola transacció
descompta l'import del saldo, acumula l'arrodoniment fins a l'euro següent i,
quan l'acumulat arriba a 1 €, l'inverteix amb ``buy_asset``. Si falla, no es
desa cap canvi.
"""

from decimal import Decimal

from supabase import Client

# Codis d'error de pay_with_card
INSUFFICIENT_BALANCE_CODE = "P0003"
IDEMPOTENCY_KEY_REUSED_CODE = "P0006"
CARD_NOT_ACTIVE_CODE = "P0010"


def pay_with_card(
    admin_client: Client,
    user_id: str,
    merchant: str,
    amount: Decimal,
    idempotency_key: str,
) -> dict:
    """Fa un pagament simulat amb la targeta de l'usuari.

    Args:
        admin_client: client de Supabase amb la clau secreta (la funció només
            la pot executar ``service_role``).
        user_id: claim ``sub`` del token validat, mai un valor de la petició.
        merchant: nom del comerç.
        amount: import positiu en euros.
        idempotency_key: UUID de la capçalera Idempotency-Key.

    Returns:
        El pagament amb els imports com a ``Decimal``. ``investment`` és la
        compra que ha provocat (``order_id``, ``status`` i ``amount``), o None.

    Raises:
        PostgrestAPIError: si la funció rebutja el pagament o falla la base de
            dades. En aquest cas no es desa cap canvi.
    """
    data = (
        admin_client.rpc(
            "pay_with_card",
            {
                "p_user_id": user_id,
                "p_merchant": merchant,
                # Com a text perquè Postgres el llegeixi com a numeric exacte
                "p_amount": str(amount),
                "p_idempotency_key": idempotency_key,
            },
        )
        .execute()
        .data
    )
    investment = data["investment"]
    return {
        **data,
        **{
            field: Decimal(data[field])
            for field in ("amount", "round_up", "round_up_pending", "balance")
        },
        "investment": investment
        and {**investment, "amount": Decimal(investment["amount"])},
    }
