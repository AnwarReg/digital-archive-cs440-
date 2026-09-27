from fastapi import FastAPI

from fastapi.responses import JSONResponse

from app.routers import archive, documents, health
from app.services.archive import ArchiveNotImplementedError

app = FastAPI(title="Digital Archive API")
app.include_router(health.router, prefix="/api")
app.include_router(documents.router, prefix="/api")

app.include_router(archive.router, prefix="/api")


@app.exception_handler(ArchiveNotImplementedError)
async def archive_not_implemented(request, exc):
    return JSONResponse(status_code=501, content={"detail": "This archive endpoint is not implemented yet."})
