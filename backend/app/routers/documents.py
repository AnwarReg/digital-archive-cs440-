"""Document endpoints.

TODO(auth): these endpoints are UNPROTECTED for now, on purpose, until the auth work lands.
Before this is deployed anywhere:
  - add `Depends(require_admin)` to every endpoint that changes data (POST, and later PATCH/DELETE),
  - set `updated_by` from the signed-in user's email (it is always NULL until then).
Development uses dummy data only (SRS DC-2), so leaving them open locally is acceptable.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Document
from app.schemas.document import DocumentCreate, DocumentRead

router = APIRouter(prefix="/documents", tags=["documents"])

DbSession = Annotated[Session, Depends(get_db)]


# TODO(auth): admin only. Add `Depends(require_admin)` and set updated_by.
@router.post("", response_model=DocumentRead, status_code=status.HTTP_201_CREATED)
def create_document(payload: DocumentCreate, db: DbSession) -> Document:
    document = Document(**payload.model_dump())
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
