from typing import Annotated

from fastapi import APIRouter, Depends, Form, UploadFile, status
from sqlalchemy.orm import Session

from app.db import get_db
from app.schemas.document_images import DocumentImageRead
from app.services import document_images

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
    page_label: Annotated[str | None, Form()] = None,
):
    return document_images.upload_image(db, document_id, file, position, page_label)


@router.get("/{document_id}/images", response_model=list[DocumentImageRead])
def list_images(document_id: int, db: DbSession):
    return document_images.list_images(db, document_id)
