from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from api import (
    account,
    alerts,
    assets,
    card,
    health,
    notifications,
    orders,
    profile,
    users,
)

app = FastAPI(title="TradeUB API")

# Origens permesos (producció, desenvolupament i local)
origins = [
    "https://tradeub.vercel.app",  # Frontend de producció (main)
    "https://tradeub-dev.vercel.app",  # Frontend de desenvolupament (develop)
    "http://localhost:5173",  # Local amb Vite
    "http://localhost:3000",  # Local (alternatiu)
]

# Configuració CORS perquè el Vue s'hi pugui connectar
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],  # Permet GET, POST, PUT, DELETE, etc.
    allow_headers=[
        "*"
    ],  # Permet tots els encapçalaments (Authorization, Content-Type, etc.)
)

# Registrem les rutes
app.include_router(users.router, prefix="/api/v1/users", tags=["Users"])
app.include_router(account.router, prefix="/api/v1/account", tags=["Account"])
app.include_router(assets.router, prefix="/api/v1/assets", tags=["Assets"])
app.include_router(orders.router, prefix="/api/v1/orders", tags=["Orders"])
app.include_router(card.router, prefix="/api/v1/card", tags=["Card"])
app.include_router(health.router, prefix="/api/v1/health", tags=["Health"])
app.include_router(profile.router, prefix="/api/v1/profile", tags=["Profile"])
app.include_router(
    notifications.router, prefix="/api/v1/notifications", tags=["Notifications"]
)
app.include_router(alerts.router, prefix="/api/v1/alerts", tags=["Alerts"])
