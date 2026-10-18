"""Protected document endpoints; all approved users may create documents."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.orm import Session

from app.db import get_db
from app.auth import ArchiveUser, require_user
from app.models import Document
from app.schemas.document import (
    DocumentCreate, DocumentPatch, DocumentRead, DocumentSearchParams, DocumentSearchResults,
)
from app.services.documents import (
    DuplicateDocumentReferenceError,
    InvalidDocumentUpdateError,
    create_document as create_document_record,
    delete_document as delete_document_record,
    list_documents,
    update_document as update_document_record,
)

router = APIRouter(prefix="/documents", tags=["documents"])

DbSession = Annotated[Session, Depends(get_db)]


@router.get("", response_model=DocumentSearchResults)
def browse_documents(params: Annotated[DocumentSearchParams, Query()], db: DbSession):
    return list_documents(db, params)


# Record the verified user's email instead of accepting an identity from the payload.
@router.post("", response_model=DocumentRead, status_code=status.HTTP_201_CREATED)
def create_document(payload: DocumentCreate, db: DbSession, user: Annotated[ArchiveUser, Depends(require_user)]) -> Document:
    try:
        return create_document_record(db, payload, user.email)
    except DuplicateDocumentReferenceError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A document with this reference already exists.",
        ) from exc


@router.patch("/{document_id}", response_model=DocumentRead)
def patch_document(
    document_id: int,
    payload: DocumentPatch,
    db: DbSession,
    user: Annotated[ArchiveUser, Depends(require_user)],
) -> Document:
    try:
        document = update_document_record(db, document_id, payload, user.email)
    except DuplicateDocumentReferenceError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A document with this reference already exists.",
        ) from exc
    except InvalidDocumentUpdateError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="The updated document metadata is invalid.",
        ) from exc
    if document is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")
    return document


@router.delete("/{document_id}", status_code=status.HTTP_204_NO_CONTENT, response_class=Response)
def delete_document(
    document_id: int,
    db: DbSession,
    user: Annotated[ArchiveUser, Depends(require_user)],
) -> Response:
    if not delete_document_record(db, document_id, user.email):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{document_id}", response_model=DocumentRead)
def get_document(document_id: int, db: DbSession) -> Document:
    document = db.get(Document, document_id)
    # Soft-deleted documents are treated exactly like documents that never existed.
    if document is None or document.deleted_at is not None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")
    return document
