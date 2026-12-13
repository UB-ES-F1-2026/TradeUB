"""Avisos de la Bústia (US11.1, #225).

Els avisos els creen triggers a la base de dades (core/notifications.py): aquí
només es llegeixen i es marquen com a llegits. No s'executen abans les ordres
pendents: pg_cron ho fa cada minut (US6.6), com a l'historial.

Només cal la sessió, no la verificació d'identitat: els avisos de seguretat
(contrasenya i PIN) també són per als usuaris que encara no l'han completat.
"""

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException
from supabase import Client, PostgrestAPIError

from core.notifications import notification_text

from .deps import get_admin_client, get_current_user, get_user_client

router = APIRouter()

NOTIFICATIONS_TABLE = "notifications"
NOTIFICATIONS_COLUMNS = (
    "id, kind, created_at, read_at, order_id, "
    "orders(side, units, rejection_reason, assets(ticker)), "
    "price_alerts(target_price, direction, assets(ticker))"
)

NOTIFICATIONS_ERROR = "No s'han pogut recuperar els avisos"
UNREAD_COUNT_ERROR = "No s'ha pogut recuperar el nombre d'avisos sense llegir"
MARK_READ_ERROR = "No s'han pogut marcar els avisos com a llegits"


def _price_alert_ticker(alert: dict | None) -> str | None:
    return ((alert or {}).get("assets") or {}).get("ticker")


@router.get("")
def list_notifications(
    user=Depends(get_current_user),
    db: Client = Depends(get_user_client),
):
    """Avisos de l'usuari, del més nou al més antic.

    Es llegeixen amb el client de l'usuari perquè s'apliqui la RLS de
    ``notifications`` i, a més, es filtren pel ``sub`` del token. El text es
    genera aquí i no es desa.

    Returns:
        ``{"notifications": [...]}``. Cada avís té ``id``, ``created_at``,
        ``text``, ``order_id`` (null si no és d'una ordre), ``ticker``
        (l'actiu d'una alerta de preu, per obrir-ne la fitxa; null en els
        altres) i ``read``.

    Raises:
        HTTPException: 500 si no es poden llegir els avisos.
    """
    try:
        response = (
            db.table(NOTIFICATIONS_TABLE)
            .select(NOTIFICATIONS_COLUMNS)
            .eq("user_id", user["sub"])
            .order("created_at", desc=True)
            # Desempat: els avisos d'una mateixa transacció tenen la mateixa data
            .order("id", desc=True)
            .execute()
        )
    except PostgrestAPIError as e:
        raise HTTPException(status_code=500, detail=NOTIFICATIONS_ERROR) from e

    return {
        "notifications": [
            {
                "id": row["id"],
                "created_at": row["created_at"],
                "text": notification_text(
                    row["kind"], row.get("orders"), row.get("price_alerts")
                ),
                "order_id": row.get("order_id"),
                "ticker": _price_alert_ticker(row.get("price_alerts")),
                "read": row.get("read_at") is not None,
            }
            for row in response.data
        ]
    }


@router.get("/unread-count")
def count_unread_notifications(
    user=Depends(get_current_user),
    db: Client = Depends(get_user_client),
):
    """Nombre d'avisos sense llegir, per al comptador de la pestanya Bústia.

    PostgREST el compta i no retorna cap fila.

    Returns:
        ``{"unread_count": int}``.

    Raises:
        HTTPException: 500 si no es pot llegir.
    """
    try:
        response = (
            db.table(NOTIFICATIONS_TABLE)
            .select("id", count="exact", head=True)
            .eq("user_id", user["sub"])
            .is_("read_at", "null")
            .execute()
        )
    except PostgrestAPIError as e:
        raise HTTPException(status_code=500, detail=UNREAD_COUNT_ERROR) from e

    return {"unread_count": response.count or 0}


@router.post("/read")
def mark_notifications_read(
    user=Depends(get_current_user),
    admin: Client = Depends(get_admin_client),
):
    """Marca com a llegits tots els avisos sense llegir de l'usuari.

    El client no pot escriure a ``notifications`` (RLS): per això el client
    d'administració, sempre amb el ``sub`` del token.

    Returns:
        ``{"marked_read": int}``, quants avisos s'han marcat.

    Raises:
        HTTPException: 500 si no es poden marcar.
    """
    try:
        response = (
            admin.table(NOTIFICATIONS_TABLE)
            .update({"read_at": datetime.now(UTC).isoformat()})
            .eq("user_id", user["sub"])
            .is_("read_at", "null")
            .execute()
        )
    except PostgrestAPIError as e:
        raise HTTPException(status_code=500, detail=MARK_READ_ERROR) from e

    return {"marked_read": len(response.data)}
