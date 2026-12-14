"""Tests del text dels avisos de la Bústia (US11.1, #225)."""

import pytest

from core.notifications import (
    GENERIC_ORDER_TEXT,
    GENERIC_PRICE_ALERT_TEXT,
    GENERIC_TEXT,
    format_eur,
    notification_text,
)


def order(side="compra", units="3", ticker="AAPL", rejection_reason=None):
    return {
        "side": side,
        "units": units,
        "rejection_reason": rejection_reason,
        "assets": {"ticker": ticker},
    }


@pytest.mark.parametrize(
    ("kind", "side", "expected"),
    [
        (
            "ordre_executada",
            "compra",
            "S'ha executat la teva ordre de compra de 3 AAPL.",
        ),
        ("ordre_executada", "venda", "S'ha executat la teva ordre de venda de 3 AAPL."),
        (
            "ordre_cancellada",
            "compra",
            "S'ha cancel·lat la teva ordre de compra de 3 AAPL.",
        ),
        ("ordre_rebutjada", "venda", "S'ha rebutjat la teva ordre de venda de 3 AAPL."),
    ],
)
def test_order_notifications_name_the_order(kind, side, expected):
    assert notification_text(kind, order(side=side)) == expected


def test_rejected_order_adds_the_reason():
    text = notification_text(
        "ordre_rebutjada",
        order(
            side="venda",
            units="2",
            rejection_reason="Unitats insuficients en el moment de l'execució.",
        ),
    )

    assert text == (
        "S'ha rebutjat la teva ordre de venda de 2 AAPL: "
        "unitats insuficients en el moment de l'execució."
    )


def test_reason_is_ignored_unless_rejected():
    text = notification_text("ordre_executada", order(rejection_reason="Motiu"))

    assert text == "S'ha executat la teva ordre de compra de 3 AAPL."


@pytest.mark.parametrize(
    ("units", "expected"),
    [
        ("0.01250000", "0,0125 BTC"),
        (2.5, "2,5 BTC"),
        ("1.00000000", "1 BTC"),
    ],
)
def test_units_have_comma_and_no_trailing_zeros(units, expected):
    text = notification_text("ordre_executada", order(units=units, ticker="BTC"))

    assert text == f"S'ha executat la teva ordre de compra de {expected}."


@pytest.mark.parametrize(
    ("kind", "expected"),
    [
        ("contrasenya_canviada", "S'ha canviat la contrasenya."),
        ("pin_canviat", "S'ha canviat el PIN de seguretat."),
    ],
)
def test_security_notifications_have_fixed_text(kind, expected):
    assert notification_text(kind, None) == expected


def test_order_notification_without_order_has_generic_text():
    assert notification_text("ordre_executada", None) == GENERIC_ORDER_TEXT
    assert (
        notification_text(
            "ordre_executada", {"side": "compra", "units": "1", "assets": None}
        )
        == GENERIC_ORDER_TEXT
    )


def test_unknown_kind_has_generic_text():
    assert notification_text("altre", None) == GENERIC_TEXT


# --- Alertes de preu (US15.1, #298) ---


def alert(direction="puja", target_price="250.00", ticker="AAPL"):
    return {
        "target_price": target_price,
        "direction": direction,
        "assets": {"ticker": ticker},
    }


@pytest.mark.parametrize(
    ("direction", "expected"),
    [
        ("puja", "AAPL ha pujat fins a 250,00 €, el preu de la teva alerta."),
        ("baixa", "AAPL ha baixat fins a 250,00 €, el preu de la teva alerta."),
    ],
)
def test_price_alert_names_the_asset_and_the_target(direction, expected):
    assert (
        notification_text("alerta_preu", None, alert(direction=direction)) == expected
    )


@pytest.mark.parametrize(
    "price_alert",
    [None, alert(ticker=None), alert(direction="altre")],
)
def test_price_alert_without_alert_has_generic_text(price_alert):
    assert (
        notification_text("alerta_preu", None, price_alert) == GENERIC_PRICE_ALERT_TEXT
    )


@pytest.mark.parametrize(
    ("amount", "expected"),
    [
        ("250.00", "250,00 €"),
        (0.5, "0,50 €"),
        ("64321.5", "64.321,50 €"),
        ("1234567.89", "1.234.567,89 €"),
    ],
)
def test_format_eur_uses_catalan_separators(amount, expected):
    assert format_eur(amount) == expected
