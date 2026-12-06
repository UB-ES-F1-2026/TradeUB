"""Càlcul del resultat realitzat a partir de les dades desades a una ordre."""

from decimal import ROUND_HALF_UP, Decimal


def calculate_realized_pnl(total, avg_price_at_execution, units) -> Decimal:
    """Retorna el resultat d'una venda arrodonit al cèntim.

    Els arguments es converteixen des de text per evitar errors de coma
    flotant. ``avg_price_at_execution`` és el preu mitjà desat en executar la
    venda i no es consulta mai a ``positions``.
    """
    result = Decimal(str(total)) - (
        Decimal(str(avg_price_at_execution)) * Decimal(str(units))
    )
    return result.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
