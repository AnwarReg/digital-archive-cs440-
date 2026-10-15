"""Database operations for document creation, detail, and paginated listing."""

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import Document, DocumentImage, DocumentLocation, Location, OcrJob
from app.schemas.document import DocumentCreate, DocumentRead, DocumentLocationRead


class DuplicateDocumentReferenceError(Exception):
    """Raised when a document reference is already in use."""


def create_document(db: Session, payload: DocumentCreate, updated_by: str) -> Document:
    document = Document(**payload.model_dump(), updated_by=updated_by)
    db.add(document)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        duplicate = db.scalar(
            select(Document.id).where(Document.reference == payload.reference)
        )
        if duplicate is not None:
            raise DuplicateDocumentReferenceError(payload.reference) from None
        raise
    db.refresh(document)
    return document


def list_documents(db: Session, page: int, page_size: int) -> dict:
    query = select(Document).where(Document.deleted_at.is_(None))
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    documents = db.scalars(
        query.order_by(Document.reference.asc(), Document.id.asc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()

    items = []
    for document in documents:
        page_count = db.scalar(
            select(func.count()).select_from(DocumentImage).where(
                DocumentImage.document_id == document.id
            )
        ) or 0
        thumbnail_id = db.scalar(
            select(DocumentImage.id)
            .where(DocumentImage.document_id == document.id)
            .order_by(DocumentImage.position.asc(), DocumentImage.id.asc())
            .limit(1)
        )
        ocr_status = db.scalar(
            select(OcrJob.status)
            .where(OcrJob.document_id == document.id)
            .order_by(OcrJob.created_at.desc(), OcrJob.id.desc())
            .limit(1)
        )
        items.append({
            "id": document.id,
            "reference": document.reference,
            "authors": document.authors or [],
            "subjects": document.subjects or [],
            "year_from": document.year_from,
            "page_count": page_count,
            "thumbnail_url": (
                f"/api/documents/{document.id}/images/{thumbnail_id}/file?variant=thumbnail"
                if thumbnail_id is not None else None
            ),
            "ocr_status": ocr_status,
        })
    return {"items": items, "total": total, "page": page, "page_size": page_size}


def get_document(db: Session, document_id: int) -> DocumentRead | None:
    document = db.scalar(select(Document).where(
        Document.id == document_id, Document.deleted_at.is_(None)
    ))
    if document is None:
        return None
    locations = db.scalars(select(Location).join(
        DocumentLocation, DocumentLocation.location_id == Location.id
    ).where(
        DocumentLocation.document_id == document_id, Location.deleted_at.is_(None)
    ).order_by(Location.name, Location.id))
    result = DocumentRead.model_validate(document)
    result.locations = [DocumentLocationRead.model_validate(location) for location in locations]
    return result
