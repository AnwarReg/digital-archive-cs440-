"""Protected document endpoints; all approved users may create documents."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.orm import Session

from app.db import get_db
from app.auth import ArchiveUser, require_user
from app.models import Document
from app.schemas.document import DocumentCreate, DocumentRead
from app.schemas.document_search import (
    DocumentFilterOptions,
    DocumentListResults,
    DocumentPageDetail,
    DocumentSearchParams,
    DocumentSearchResults,
)
from app.services import document_search

router = APIRouter(tags=["documents"])

DbSession = Annotated[Session, Depends(get_db)]


# Record the verified user's email instead of accepting an identity from the payload.
@router.post("/documents", response_model=DocumentRead, status_code=status.HTTP_201_CREATED)
def create_document(payload: DocumentCreate, db: DbSession, user: Annotated[ArchiveUser, Depends(require_user)]) -> Document:
    document = Document(**payload.model_dump(), updated_by=user.email)
    db.add(document)
    db.commit()
    db.refresh(document)  # load the id and timestamps the database generated
    return document


@router.get("/documents/{document_id}", response_model=DocumentRead)
def get_document(document_id: int, db: DbSession) -> Document:
    document = db.get(Document, document_id)
    # Soft-deleted documents are treated exactly like documents that never existed.
    if document is None or document.deleted_at is not None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")
    return document


@router.get("/documents", response_model=DocumentListResults)
def list_documents(
    db: DbSession,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 6,
):
    return document_search.list_documents(db, page, page_size)


@router.get("/search", response_model=DocumentSearchResults)
def search_documents(params: Annotated[DocumentSearchParams, Query()], db: DbSession):
    return document_search.search_documents(db, params)


@router.get("/filters", response_model=DocumentFilterOptions)
def get_document_filters(db: DbSession):
    return document_search.get_filters(db)


@router.get("/pages/{page_id}", response_model=DocumentPageDetail)
def get_document_page(page_id: str, db: DbSession):
    return document_search.get_document_page(db, page_id)


@router.get(
    "/pages/{page_id}/image",
    response_class=Response,
    responses={200: {"content": {"image/jpeg": {}, "image/png": {}, "image/webp": {}}}},
)
def get_document_image(page_id: str, variant: Literal["full", "thumbnail"] = "full"):
    return document_search.get_document_image(page_id, variant)
