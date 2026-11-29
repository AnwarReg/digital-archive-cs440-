from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Form, UploadFile, status
from fastapi.responses import FileResponse, Response
from sqlalchemy.orm import Session

from app.db import get_db
from app.auth import ArchiveUser, require_editor
from app.schemas.document_images import DocumentImageOrder, DocumentImageRead, DocumentImageUpdate, ImageCrop, ImageRotation, ImageSplit, OcrRegion, TranscriptUpdate
from app.services import document_images, image_edits

router = APIRouter(prefix="/documents", tags=["document-images"])

DbSession = Annotated[Session, Depends(get_db)]


@router.post(
    "/{document_id}/images",
    response_model=DocumentImageRead,
    status_code=status.HTTP_201_CREATED,
)
def upload_image(
    document_id: int,
    file: UploadFile,
    position: Annotated[int, Form()],
    db: DbSession,
    _editor: Annotated[ArchiveUser, Depends(require_editor)],
    page_label: Annotated[str | None, Form()] = None,
):
    return document_images.upload_image(db, document_id, file, position, page_label)


@router.get(
    "/{document_id}/images/{image_id}/file",
    response_class=FileResponse,
    responses={200: {"content": {"image/jpeg": {}}}},
)
def get_image_file(
    document_id: int,
    image_id: int,
    db: DbSession,
    variant: Literal["full", "thumbnail"] = "full",
    v: str | None = None,
):
    path, media_type = document_images.get_image_file(db, document_id, image_id, variant)
    # Only versioned URLs change after an edit; older URLs must be checked again before reuse.
    return FileResponse(path, media_type=media_type, headers={
        "Cache-Control": "private, max-age=600" if v else "private, no-cache",
        "Vary": "Authorization",
        "X-Content-Type-Options": "nosniff",
    })


@router.patch("/{document_id}/images/{image_id}", response_model=DocumentImageRead)
def update_image(document_id: int, image_id: int, body: DocumentImageUpdate, db: DbSession,
                 user: Annotated[ArchiveUser, Depends(require_editor)]):
    return document_images.update_image(db, document_id, image_id, body)


@router.post("/{document_id}/images/{image_id}/crop", response_model=DocumentImageRead)
def crop_image(document_id: int, image_id: int, body: ImageCrop, db: DbSession,
               user: Annotated[ArchiveUser, Depends(require_editor)]):
    return image_edits.crop_image(db, document_id, image_id, body)


@router.post("/{document_id}/images/{image_id}/undo-crop", response_model=DocumentImageRead)
def undo_crop(document_id: int, image_id: int, db: DbSession,
              user: Annotated[ArchiveUser, Depends(require_editor)]):
    return image_edits.undo_crop(db, document_id, image_id)


@router.post("/{document_id}/images/{image_id}/rotate", response_model=DocumentImageRead)
def rotate_image(document_id: int, image_id: int, body: ImageRotation, db: DbSession,
                 user: Annotated[ArchiveUser, Depends(require_editor)]):
    return image_edits.rotate_image(db, document_id, image_id, body)


@router.post("/{document_id}/images/{image_id}/split", response_model=list[DocumentImageRead])
def split_image(document_id: int, image_id: int, body: ImageSplit, db: DbSession,
                user: Annotated[ArchiveUser, Depends(require_editor)]):
    return image_edits.split_image(db, document_id, image_id, body)


@router.post("/{document_id}/images/{image_id}/undo-split", response_model=DocumentImageRead)
def undo_split(document_id: int, image_id: int, db: DbSession,
               user: Annotated[ArchiveUser, Depends(require_editor)]):
    return image_edits.undo_split(db, document_id, image_id)


@router.put("/{document_id}/images/{image_id}/ocr-region", response_model=DocumentImageRead)
def update_ocr_region(document_id: int, image_id: int, body: OcrRegion, db: DbSession,
                      user: Annotated[ArchiveUser, Depends(require_editor)]):
    return document_images.update_ocr_region(db, document_id, image_id, body)


@router.put("/{document_id}/images/{image_id}/transcript", response_model=DocumentImageRead)
def save_transcript(document_id: int, image_id: int, body: TranscriptUpdate, db: DbSession,
                    user: Annotated[ArchiveUser, Depends(require_editor)]):
    return document_images.save_transcript(db, document_id, image_id, body)


@router.put(
    "/{document_id}/images/order",
    response_model=list[DocumentImageRead],
    responses={
        404: {"description": "Document not found"},
        409: {"description": "An OCR job is processing this document"},
        422: {"description": "image_ids is not exactly this document's pages"},
    },
)
def reorder_images(document_id: int, body: DocumentImageOrder, db: DbSession,
                   _editor: Annotated[ArchiveUser, Depends(require_editor)]):
    """Save the document's complete new page order; returns the pages in that order."""
    return document_images.reorder_images(db, document_id, body)


@router.delete("/{document_id}/images/{image_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_image(document_id: int, image_id: int, db: DbSession,
                 user: Annotated[ArchiveUser, Depends(require_editor)]):
    document_images.delete_image(db, document_id, image_id)


@router.get("/{document_id}/images", response_model=list[DocumentImageRead])
def list_images(document_id: int, db: DbSession):
    return document_images.list_images(db, document_id)
