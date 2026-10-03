"""Protected document endpoints; all approved users may create documents."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.db import get_db
from app.auth import ArchiveUser, require_user
from app.models import Document
from app.schemas.document import DocumentCreate, DocumentRead

router = APIRouter(prefix="/documents", tags=["documents"])

DbSession = Annotated[Session, Depends(get_db)]


# Record the verified user's email instead of accepting an identity from the payload.
@router.post("", response_model=DocumentRead, status_code=status.HTTP_201_CREATED)
def create_document(payload: DocumentCreate, db: DbSession, user: Annotated[ArchiveUser, Depends(require_user)]) -> Document:
    document = Document(**payload.model_dump(), updated_by=user.email)
    db.add(document)
    db.commit()
    db.refresh(document)  # load the id and timestamps the database generated
    return document


@router.get("/{document_id}", response_model=DocumentRead)
def get_document(document_id: int, db: DbSession) -> Document:
    document = db.get(Document, document_id)
    # Soft-deleted documents are treated exactly like documents that never existed.
    if document is None or document.deleted_at is not None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")
    return document
