"""Avisos de la Bústia (US11.1, #225).

Els avisos els creen els triggers de
supabase/migrations/20261207120000_notifications.sql i
supabase/migrations/20261207120100_notifications_pin.sql. El text no es desa:
es genera aquí a partir del ``kind`` i de l'ordre, com fa ``movement_concept``
a l'historial, perquè es pugui canviar sense tocar les files desades.
"""

from core.orders import format_units

ORDER_EXECUTED = "ordre_executada"
ORDER_REJECTED = "ordre_rebutjada"
ORDER_CANCELLED = "ordre_cancellada"
PASSWORD_CHANGED = "contrasenya_canviada"
PIN_CHANGED = "pin_canviat"

ORDER_VERBS = {
    ORDER_EXECUTED: "executat",
    ORDER_REJECTED: "rebutjat",
    ORDER_CANCELLED: "cancel·lat",
}
SECURITY_TEXTS = {
    PASSWORD_CHANGED: "S'ha canviat la contrasenya.",
    PIN_CHANGED: "S'ha canviat el PIN de seguretat.",
}
# Si l'avís no té l'ordre (no s'hauria de donar, el check ho impedeix)
GENERIC_ORDER_TEXT = "Hi ha novetats en una de les teves ordres."
GENERIC_TEXT = "Tens un avís nou."


def _lowercase_first(text: str) -> str:
    return text[:1].lower() + text[1:]


def notification_text(kind: str, order: dict | None) -> str:
    """Text visible d'un avís, generat al servidor i no desat.

    Args:
        kind: tipus de l'avís (la columna ``kind``).
        order: l'ordre de l'avís amb ``side``, ``units``, ``rejection_reason``
            i ``assets`` (``ticker``), o None en els avisos de seguretat.

    Returns:
        Per exemple "S'ha executat la teva ordre de compra de 3 AAPL." o
        "S'ha rebutjat la teva ordre de venda de 2 AAPL: unitats
        insuficients en el moment de l'execució.".
    """
    if kind in SECURITY_TEXTS:
        return SECURITY_TEXTS[kind]
    if kind not in ORDER_VERBS:
        return GENERIC_TEXT
    asset = (order or {}).get("assets") or {}
    if not order or not asset.get("ticker"):
        return GENERIC_ORDER_TEXT

    text = (
        f"S'ha {ORDER_VERBS[kind]} la teva ordre de {order['side']} "
        f"de {format_units(order['units'])} {asset['ticker']}"
    )
    reason = order.get("rejection_reason")
    if kind == ORDER_REJECTED and reason:
        return f"{text}: {_lowercase_first(reason)}"
    return f"{text}."
