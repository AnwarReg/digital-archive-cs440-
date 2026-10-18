"""Database operations for document creation, updates, deletion, and listing."""

from datetime import datetime, timezone

from pydantic import ValidationError

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import Document, DocumentImage, OcrJob
from app.schemas.document import DocumentCreate, DocumentPatch


class DuplicateDocumentReferenceError(Exception):
    """Raised when a document reference is already in use."""


class InvalidDocumentUpdateError(Exception):
    """Raised when a partial update would leave document metadata invalid."""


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


def update_document(db: Session, document_id: int, payload: DocumentPatch, updated_by: str) -> Document | None:
    document = db.get(Document, document_id)
    if document is None or document.deleted_at is not None:
        return None

    changes = payload.model_dump(exclude_unset=True)
    merged = {
        "reference": document.reference,
        "authors": document.authors or [],
        "subjects": document.subjects or [],
        "year_from": document.year_from,
        "year_to": document.year_to,
    }
    merged.update(changes)
    try:
        validated = DocumentCreate(**merged)
    except ValidationError as exc:
        raise InvalidDocumentUpdateError(str(exc)) from exc

    for field in changes:
        setattr(document, field, getattr(validated, field))
    document.updated_by = updated_by
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        duplicate = db.scalar(select(Document.id).where(
            Document.reference == validated.reference, Document.id != document_id
        ))
        if duplicate is not None:
            raise DuplicateDocumentReferenceError(validated.reference) from None
        raise
    db.refresh(document)
    return document


def delete_document(db: Session, document_id: int, deleted_by: str) -> bool:
    document = db.get(Document, document_id)
    if document is None or document.deleted_at is not None:
        return False
    document.deleted_at = datetime.now(timezone.utc)
    document.updated_by = deleted_by
    db.query(OcrJob).filter(
        OcrJob.document_id == document_id,
        OcrJob.status == "pending",
    ).update(
        {
            OcrJob.status: "failed",
            OcrJob.error: "Document deleted before OCR started.",
            OcrJob.finished_at: func.now(),
        },
        synchronize_session=False,
    )
    db.commit()
    return True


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
