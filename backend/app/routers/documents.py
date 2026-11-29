"""Protected document endpoints; all approved users may create documents."""

from typing import Annotated

from fastapi import APIRouter, Depends, Form, HTTPException, Path, Query, Response, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.db import get_db
from app.auth import ArchiveUser, require_editor
from app.models import Document
from app.services import document_locations, ocr_examples
from app.schemas.document import (
    DocumentCreate, DocumentRead, DocumentSearchParams, DocumentSearchResults,
    DocumentLocationCreate, DocumentLocationLink,
    DocumentPatch,
)
from app.services.documents import (
    DocumentOcrInProgressError,
    DuplicateDocumentReferenceError,
    InvalidDocumentUpdateError,
    create_document as create_document_record,
    delete_document as delete_document_record,
    list_documents,
    update_document as update_document_record,
    get_document as get_document_record,
    get_searchable_pdf as get_searchable_pdf_record,
)

router = APIRouter(prefix="/documents", tags=["documents"])

DbSession = Annotated[Session, Depends(get_db)]


@router.get("", response_model=DocumentSearchResults)
def browse_documents(params: Annotated[DocumentSearchParams, Query()], db: DbSession):
    return list_documents(db, params)


# Record the verified user's email instead of accepting an identity from the payload.
@router.post("", response_model=DocumentRead, status_code=status.HTTP_201_CREATED)
def create_document(payload: DocumentCreate, db: DbSession, user: Annotated[ArchiveUser, Depends(require_editor)]) -> Document:
    try:
        return create_document_record(db, payload, user.email)
    except DuplicateDocumentReferenceError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A document with this reference already exists.",
        ) from exc


@router.post(
    "/{document_id}/ocr-example",
    response_model=DocumentRead,
    status_code=status.HTTP_201_CREATED,
    responses={
        404: {"description": "Document not found"},
        409: {"description": "The document already has an OCR example"},
        413: {"description": "Image too large"},
        415: {"description": "Not a JPEG, PNG, or NEF image"},
    },
)
def add_ocr_example(
    document_id: Annotated[int, Path(gt=0)],
    file: UploadFile,
    text: Annotated[str, Form()],
    db: DbSession,
    user: Annotated[ArchiveUser, Depends(require_editor)],
):
    """Attach an example of the document's handwriting (image + exact text) for text recognition.

    Optional, added once right after the document is created; it cannot be replaced.
    """
    ocr_examples.add_example(db, document_id, file, text, user.email)
    return get_document_record(db, document_id)


@router.patch("/{document_id}", response_model=DocumentRead)
def patch_document(
    document_id: int,
    payload: DocumentPatch,
    db: DbSession,
    user: Annotated[ArchiveUser, Depends(require_editor)],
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
    user: Annotated[ArchiveUser, Depends(require_editor)],
) -> Response:
    try:
        deleted = delete_document_record(db, document_id, user.email)
    except DocumentOcrInProgressError as exc:
        raise HTTPException(status_code=409, detail="OCR is processing this document. Try again after it finishes.") from exc
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{document_id}", response_model=DocumentRead)
def get_document(document_id: Annotated[int, Path(gt=0)], db: DbSession):
    document = get_document_record(db, document_id)
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found")
    return document


@router.get("/{document_id}/searchable-pdf", response_class=FileResponse)
def download_searchable_pdf(document_id: Annotated[int, Path(gt=0)], db: DbSession):
    # This router's auth dependency protects the PDF just like the page images.
    pdf_path = get_searchable_pdf_record(db, document_id)
    if pdf_path is None:
        raise HTTPException(status_code=404, detail="Searchable PDF is not ready or document was not found")
    return FileResponse(
        pdf_path,
        media_type="application/pdf",
        filename=f"document-{document_id}-searchable.pdf",
        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
    )


@router.post("/{document_id}/locations", response_model=DocumentLocationLink,
             status_code=201, responses={
                 401: {"description": "Missing or invalid session"},
                 403: {"description": "Account not approved"},
                 404: {"description": "Document or location not found"},
                 409: {"description": "Location already linked"},
             })
def link_location(document_id: Annotated[int, Path(gt=0)],
                  payload: DocumentLocationCreate, db: DbSession,
                  user: Annotated[ArchiveUser, Depends(require_editor)]):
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
                    user: Annotated[ArchiveUser, Depends(require_editor)]):
    document_locations.unlink_location(db, document_id, location_id, user.email)
    return Response(status_code=204)
