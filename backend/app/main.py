from typing import Annotated
from fastapi import Depends, FastAPI

from fastapi.responses import JSONResponse


from app.routers import archive, document_images, documents, filters, geocoding, health, locations, location_images, ocr_jobs, site
from app.services.locations import DuplicateLocationName, LocationNotFound
from app.services.media import MediaError

from app.services.document_locations import AssociationParentNotFound, DuplicateDocumentLocation
from app.services.archive import ArchiveNotImplementedError
from app.auth import ArchiveUser, require_user

app = FastAPI(title="Digital Archive API")
app.include_router(health.router, prefix="/api")
app.include_router(documents.router, prefix="/api", dependencies=[Depends(require_user)])
app.include_router(filters.router, prefix="/api", dependencies=[Depends(require_user)])
app.include_router(location_images.router, prefix="/api", dependencies=[Depends(require_user)])
app.include_router(locations.router, prefix="/api", dependencies=[Depends(require_user)])
app.include_router(document_images.router, prefix="/api", dependencies=[Depends(require_user)])
app.include_router(ocr_jobs.router, prefix="/api", dependencies=[Depends(require_user)])
app.include_router(geocoding.router, prefix="/api", dependencies=[Depends(require_user)])

app.include_router(archive.router, prefix="/api", dependencies=[Depends(require_user)])
app.include_router(site.router, prefix="/api")


# The frontend checks backend authorization before mounting archive screens.
@app.get("/api/auth/me")
def current_user(user: Annotated[ArchiveUser, Depends(require_user)]):
    return {"email": user.email}


@app.exception_handler(ArchiveNotImplementedError)
async def archive_not_implemented(request, exc):
    return JSONResponse(status_code=501, content={"detail": "This archive endpoint is not implemented yet."})


@app.exception_handler(DuplicateLocationName)
async def duplicate_location_name(request, exc):
    return JSONResponse(status_code=409, content={"detail": "Location name already exists"})


@app.exception_handler(LocationNotFound)
async def location_not_found(request, exc):
    return JSONResponse(status_code=404, content={"detail": "Location not found"})


@app.exception_handler(MediaError)
async def media_error(request, exc):
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})

@app.exception_handler(AssociationParentNotFound)
async def association_parent_not_found(request, exc):
    return JSONResponse(status_code=404, content={"detail": str(exc)})


@app.exception_handler(DuplicateDocumentLocation)
async def duplicate_document_location(request, exc):
    return JSONResponse(status_code=409, content={"detail": "Location already linked"})
