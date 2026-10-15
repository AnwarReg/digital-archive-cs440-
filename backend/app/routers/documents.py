"""Protected document endpoints; all approved users may create documents."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Response, status
from sqlalchemy.orm import Session

from app.db import get_db
from app.auth import ArchiveUser, require_user
from app.models import Document
from app.services import document_locations
from app.schemas.document import (
    DocumentCreate,
    DocumentListResults,
    DocumentLocationCreate,
    DocumentLocationLink,
    DocumentRead,
)
from app.services.documents import (
    DuplicateDocumentReferenceError,
    create_document as create_document_record,
    list_documents,
    get_document as get_document_record,
)

router = APIRouter(prefix="/documents", tags=["documents"])
DbSession = Annotated[Session, Depends(get_db)]


@router.get("", response_model=DocumentListResults)
def browse_documents(
    db: DbSession,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 6,
):
    return list_documents(db, page, page_size)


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
def get_document(document_id: Annotated[int, Path(gt=0)], db: DbSession):
    document = get_document_record(db, document_id)
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found")
    return document


@router.post("/{document_id}/locations", response_model=DocumentLocationLink,
             status_code=201, responses={
                 401: {"description": "Missing or invalid session"},
                 403: {"description": "Account not approved"},
                 404: {"description": "Document or location not found"},
                 409: {"description": "Location already linked"},
             })
def link_location(document_id: Annotated[int, Path(gt=0)],
                  payload: DocumentLocationCreate, db: DbSession,
                  user: Annotated[ArchiveUser, Depends(require_user)]):
    document_locations.link_location(db, document_id, payload.location_id, user.email)
    return {"document_id": document_id, "location_id": payload.location_id}


@router.delete("/{document_id}/locations/{location_id}", status_code=204,
               response_class=Response, responses={
                   401: {"description": "Missing or invalid session"},
                   403: {"description": "Account not approved"},
                   404: {"description": "Document or location not found"},
               })
def unlink_location(document_id: Annotated[int, Path(gt=0)],
                    location_id: Annotated[int, Path(gt=0)], db: DbSession,
                    user: Annotated[ArchiveUser, Depends(require_user)]):
    document_locations.unlink_location(db, document_id, location_id, user.email)
    return Response(status_code=204)
