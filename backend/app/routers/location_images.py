from typing import Annotated, Literal

from fastapi import APIRouter, Depends, File, Form, Path, UploadFile, status
from fastapi.responses import FileResponse, Response
from sqlalchemy.orm import Session

from app.db import get_db
from app.auth import ArchiveUser, require_editor
from app.schemas.location import LocationImageOrder, LocationImageUpdate, LocationImageUploadRead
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
                 _editor: Annotated[ArchiveUser, Depends(require_editor)],
                 file: Annotated[UploadFile, File()],
                 position: Annotated[int, Form(gt=0)],
                 caption: Annotated[str | None, Form()] = None):
    return location_images.upload_image(db, location_id, file.file, file.content_type, position, caption)


@router.put("/{location_id}/images/order", response_model=list[LocationImageUploadRead],
            responses={404: {"description": "Location not found"},
                       422: {"description": "Image IDs must list every photo exactly once"}})
def reorder_images(location_id: PositiveId, body: LocationImageOrder, db: DbSession,
                   _editor: Annotated[ArchiveUser, Depends(require_editor)]):
    return location_images.reorder_images(db, location_id, body.image_ids)


@router.patch("/{location_id}/images/{image_id}", response_model=LocationImageUploadRead,
             responses={404: {"description": "Location or image not found"},
                        409: {"description": "Position already taken"}})
def update_image(location_id: PositiveId, image_id: PositiveId,
                 body: LocationImageUpdate, db: DbSession,
                 _editor: Annotated[ArchiveUser, Depends(require_editor)]):
    return location_images.update_image(db, location_id, image_id, body)


@router.delete("/{location_id}/images/{image_id}", status_code=status.HTTP_204_NO_CONTENT,
               response_class=Response,
               responses={404: {"description": "Location or image not found"}})
def delete_image(location_id: PositiveId, image_id: PositiveId, db: DbSession,
                 _editor: Annotated[ArchiveUser, Depends(require_editor)]):
    location_images.delete_image(db, location_id, image_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{location_id}/images/{image_id}/file", response_class=FileResponse,
            responses={200: {"content": {"image/jpeg": {}}}})
def get_image_file(location_id: PositiveId, image_id: PositiveId, db: DbSession,
                   variant: Literal["full", "thumbnail"] = "full"):
    path = location_images.get_image_file(db, location_id, image_id, variant)
    # Keep protected photos in the requesting browser; session changes must vary cache entries.
    return FileResponse(path, media_type="image/jpeg", headers={
        "Cache-Control": "private, max-age=600",
        "Vary": "Authorization",
        "X-Content-Type-Options": "nosniff",
    })
