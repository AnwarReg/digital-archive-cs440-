from typing import Annotated, Literal

from fastapi import APIRouter, Depends, File, Form, Path, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.db import get_db
from app.schemas.location import LocationImageUploadRead
from app.services import location_images

router = APIRouter(prefix="/locations", tags=["location images"], responses={
    401: {"description": "Missing or invalid session"},
    403: {"description": "Account not approved"},
    404: {"description": "Location or image not found"},
})
DbSession = Annotated[Session, Depends(get_db)]
PositiveId = Annotated[int, Path(gt=0)]


@router.post("/{location_id}/images", response_model=LocationImageUploadRead, status_code=201,
             responses={409: {"description": "Position already taken"},
                        413: {"description": "Byte, pixel or dimension limit exceeded"},
                        415: {"description": "Unsupported or MIME-mismatched image"},
                        422: {"description": "Invalid fields or corrupt image"}})
def upload_image(location_id: PositiveId, db: DbSession,
                 file: Annotated[UploadFile, File()],
                 position: Annotated[int, Form(gt=0)],
                 caption: Annotated[str | None, Form()] = None):
    return location_images.upload_image(db, location_id, file.file, file.content_type, position, caption)


@router.get("/{location_id}/images/{image_id}/file", response_class=FileResponse,
            responses={200: {"content": {"image/jpeg": {}}}})
def get_image_file(location_id: PositiveId, image_id: PositiveId, db: DbSession,
                   variant: Literal["full", "thumbnail"] = "full"):
    path = location_images.get_image_file(db, location_id, image_id, variant)
    return FileResponse(path, media_type="image/jpeg", headers={
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    })
