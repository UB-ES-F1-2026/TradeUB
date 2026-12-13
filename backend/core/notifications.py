"""Avisos de la Bústia (US11.1, #225).

Els avisos els creen els triggers de
supabase/migrations/20261207120000_notifications.sql,
supabase/migrations/20261207120100_notifications_pin.sql i, els de les
alertes de preu (US15.1, #298),
supabase/migrations/20261213120000_price_alerts.sql. El text no es desa: es
genera aquí a partir del ``kind`` i de l'ordre o l'alerta, com fa
``movement_concept`` a l'historial, perquè es pugui canviar sense tocar les
files desades.
"""

from decimal import Decimal

from core.orders import format_units

ORDER_EXECUTED = "ordre_executada"
ORDER_REJECTED = "ordre_rebutjada"
ORDER_CANCELLED = "ordre_cancellada"
PASSWORD_CHANGED = "contrasenya_canviada"
PIN_CHANGED = "pin_canviat"
PRICE_ALERT = "alerta_preu"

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
# Si l'avís no té l'alerta (tampoc s'hauria de donar)
GENERIC_PRICE_ALERT_TEXT = "S'ha disparat una de les teves alertes de preu."
PRICE_ALERT_VERBS = {"puja": "pujat", "baixa": "baixat"}


def format_eur(amount) -> str:
    """Import per a un text visible, amb 2 decimals, punt de milers i coma
    decimal ("1.234,50 €")."""
    text = f"{Decimal(str(amount)):,.2f}"
    return text.replace(",", " ").replace(".", ",").replace(" ", ".") + " €"


def _price_alert_text(alert: dict | None) -> str:
    asset = (alert or {}).get("assets") or {}
    verb = PRICE_ALERT_VERBS.get((alert or {}).get("direction"))
    if not alert or not asset.get("ticker") or not verb:
        return GENERIC_PRICE_ALERT_TEXT
    return (
        f"{asset['ticker']} ha {verb} fins a {format_eur(alert['target_price'])}, "
        "el preu de la teva alerta."
    )


def _lowercase_first(text: str) -> str:
    return text[:1].lower() + text[1:]


def notification_text(kind: str, order: dict | None, alert: dict | None = None) -> str:
    """Text visible d'un avís, generat al servidor i no desat.

    Args:
        kind: tipus de l'avís (la columna ``kind``).
        order: l'ordre de l'avís amb ``side``, ``units``, ``rejection_reason``
            i ``assets`` (``ticker``), o None si no és un avís d'ordre.
        alert: l'alerta de preu de l'avís amb ``target_price``, ``direction``
            i ``assets`` (``ticker``), o None si no és un avís d'alerta.

    Returns:
        Per exemple "S'ha executat la teva ordre de compra de 3 AAPL.",
        "S'ha rebutjat la teva ordre de venda de 2 AAPL: unitats
        insuficients en el moment de l'execució." o "AAPL ha pujat fins a
        250,00 €, el preu de la teva alerta.".
    """
    if kind == PRICE_ALERT:
        return _price_alert_text(alert)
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
