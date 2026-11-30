from typing import Annotated
from fastapi import Depends, FastAPI

from fastapi.responses import JSONResponse

from app.routers import document_images, documents, filters, geocoding, health, locations, location_images, ocr_examples, ocr_jobs, site
from app.services.locations import DuplicateLocationName, LocationNotFound
from app.services.media import MediaError

from app.services.document_locations import AssociationParentNotFound, DuplicateDocumentLocation
from app.auth import ArchiveUser, allow_reader, require_editor, require_user

app = FastAPI(title="Digital Archive API")
app.include_router(health.router, prefix="/api")
app.include_router(site.router, prefix="/api")

# Read routes: anonymous access allowed when site_config.public_read is true, auth required otherwise.
app.include_router(documents.router, prefix="/api", dependencies=[Depends(allow_reader)])
app.include_router(filters.router, prefix="/api", dependencies=[Depends(allow_reader)])
app.include_router(locations.router, prefix="/api", dependencies=[Depends(allow_reader)])
app.include_router(document_images.router, prefix="/api", dependencies=[Depends(allow_reader)])
app.include_router(location_images.router, prefix="/api", dependencies=[Depends(allow_reader)])
app.include_router(ocr_jobs.router, prefix="/api", dependencies=[Depends(allow_reader)])

# Editor-only routes: always require an approved session.
# (ocr_jobs write handler uses inline require_editor)
app.include_router(geocoding.router, prefix="/api", dependencies=[Depends(require_editor)])
app.include_router(ocr_examples.router, prefix="/api", dependencies=[Depends(require_editor)])


# The frontend checks backend authorization before mounting archive screens.
@app.get("/api/auth/me")
def current_user(user: Annotated[ArchiveUser, Depends(require_user)]):
    return {"email": user.email}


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
