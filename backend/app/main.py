from fastapi import FastAPI

from app.routers import documents, health

app = FastAPI(title="Digital Archive API")
app.include_router(health.router, prefix="/api")
app.include_router(documents.router, prefix="/api")
