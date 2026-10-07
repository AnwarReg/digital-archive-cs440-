"""Protected document endpoints; all approved users may create documents."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.db import get_db
from app.auth import ArchiveUser, require_user
from app.models import Document
from app.schemas.document import (
    DocumentCreate, DocumentRead, DocumentSearchParams, DocumentSearchRequest,
    DocumentSearchResults,
)
from app.services.documents import (
    DuplicateDocumentReferenceError,
    create_document as create_document_record,
    list_documents,
)

router = APIRouter(prefix="/documents", tags=["documents"])

DbSession = Annotated[Session, Depends(get_db)]


@router.get("", response_model=DocumentSearchResults)
def browse_documents(params: Annotated[DocumentSearchParams, Query()], db: DbSession):
    return list_documents(db, params)


@router.get("/search", response_model=DocumentSearchResults)
def search_documents(params: Annotated[DocumentSearchRequest, Query()], db: DbSession):
    return list_documents(db, params, include_snippet=True)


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


@router.get("/{document_id}", response_model=DocumentRead)
def get_document(document_id: int, db: DbSession) -> Document:
    document = db.get(Document, document_id)
    # Soft-deleted documents are treated exactly like documents that never existed.
    if document is None or document.deleted_at is not None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")
    return document
