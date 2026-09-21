from fastapi import FastAPI

from app.routes import router

app = FastAPI(title="Digital Archive API")
app.include_router(router, prefix="/api")
