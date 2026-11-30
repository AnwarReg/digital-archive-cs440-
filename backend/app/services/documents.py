"""Database operations for document creation, detail, browsing, and search."""

from pathlib import Path, PurePosixPath
from hashlib import sha256

from fastapi import HTTPException, status
from pydantic import ValidationError

from sqlalchemy import String, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import Document, DocumentImage, DocumentLocation, Location, OcrExample, OcrJob
from app.services import media
from app.services.media import MediaError
from app.schemas.document import (
    DocumentCreate,
    DocumentLocationRead,
    DocumentPatch,
    DocumentRead,
    DocumentSearchParams,
)


class DuplicateDocumentReferenceError(Exception):
    """Raised when a document reference is already in use."""


class InvalidDocumentUpdateError(Exception):
    """Raised when a partial update would leave document metadata invalid."""


class DocumentOcrInProgressError(Exception):
    """Raised when OCR is actively writing to a document."""


def create_document(db: Session, payload: DocumentCreate, updated_by: str) -> Document:
    if payload.ocr_example_id is not None and db.get(OcrExample, payload.ocr_example_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, detail="That OCR example is no longer in the library.")
    document = Document(**payload.model_dump(), updated_by=updated_by)
    db.add(document)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        duplicate = db.scalar(
            select(Document.id).where(Document.reference == payload.reference, Document.deleted_at.is_(None))
        )
        if duplicate is not None:
            raise DuplicateDocumentReferenceError(payload.reference) from None
        raise
    db.refresh(document)
    return document


def update_document(
    db: Session, document_id: int, payload: DocumentPatch, updated_by: str
) -> Document | None:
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
        duplicate = db.scalar(
            select(Document.id).where(
                Document.reference == validated.reference,
                Document.id != document_id,
                Document.deleted_at.is_(None),
            )
        )
        if duplicate is not None:
            raise DuplicateDocumentReferenceError(validated.reference) from None
        raise
    db.refresh(document)
    return document


def delete_document(db: Session, document_id: int, deleted_by: str) -> bool:
    document = db.scalar(select(Document).where(
        Document.id == document_id, Document.deleted_at.is_(None)
    ).with_for_update())
    if document is None:
        return False
    processing = db.scalar(select(OcrJob.id).where(
        OcrJob.document_id == document_id, OcrJob.status == "processing"
    ).with_for_update())
    if processing is not None:
        raise DocumentOcrInProgressError()

    # Check storage before removing the record. The database cascades page,
    # location-link, and OCR-job rows when this document is deleted.
    if not media.storage_root().is_dir():
        raise MediaError(503, "Media storage is unavailable")
    db.delete(document)
    db.commit()
    media.remove_document_media(document_id)
    return True


def _location_names(document_id):
    return (
        select(func.string_agg(func.concat_ws(" ", Location.name, Location.modern_name), " "))
        .select_from(DocumentLocation)
        .join(Location, Location.id == DocumentLocation.location_id)
        .where(
            DocumentLocation.document_id == document_id,
            Location.deleted_at.is_(None),
        )
        .scalar_subquery()
    )


def _metadata_text(document_id=None):
    document_id = document_id if document_id is not None else Document.id
    return func.concat_ws(
        " ", Document.reference, func.array_to_string(Document.authors, " "),
        func.array_to_string(Document.subjects, " "), func.array_to_string(Document.keywords, " "), Document.summary,
        func.cast(Document.year_from, String), func.cast(Document.year_to, String),
        _location_names(document_id),
    )


def list_documents(db: Session, params: DocumentSearchParams):
    query = select(Document).where(Document.deleted_at.is_(None))

    if params.authors:
        query = query.where(Document.authors.overlap(params.authors))
    if params.subjects:
        query = query.where(Document.subjects.overlap(params.subjects))
    if params.year_from is not None:
        # A missing endpoint uses the recorded endpoint as the document's year.
        # This keeps one-sided document dates from matching every lower bound.
        query = query.where(func.coalesce(Document.year_to, Document.year_from) >= params.year_from)
    if params.year_to is not None:
        query = query.where(func.coalesce(Document.year_from, Document.year_to) <= params.year_to)
    if params.location_id is not None:
        query = query.where(
            select(DocumentLocation.document_id)
            .join(Location, Location.id == DocumentLocation.location_id)
            .where(
                DocumentLocation.document_id == Document.id,
                DocumentLocation.location_id == params.location_id,
                Location.deleted_at.is_(None),
            )
            .exists()
        )

    tsquery = None
    metadata_vector = None
    if params.q and params.q.strip():
        # Preserve quoted phrases while letting PostgreSQL safely parse punctuation.
        tsquery = func.websearch_to_tsquery("simple", params.q.strip())
        metadata_vector = func.to_tsvector("simple", _metadata_text())
        matches_metadata = metadata_vector.op("@@")(tsquery)
        matches_ocr = (
            select(DocumentImage.id)
            .where(
                DocumentImage.document_id == Document.id,
                DocumentImage.ocr_text.is_not(None),
                func.to_tsvector("simple", DocumentImage.ocr_text).op("@@")(tsquery),
            )
            .exists()
        )
        # Metadata filters above narrow the candidate set before full-text search.
        query = query.where(or_(matches_metadata, matches_ocr))

    total = db.scalar(select(func.count()).select_from(query.order_by(None).subquery())) or 0
    if params.sort == "relevance" and tsquery is not None:
        ocr_rank = (
            select(func.max(func.ts_rank(func.to_tsvector("simple", DocumentImage.ocr_text), tsquery)))
            .where(
                DocumentImage.document_id == Document.id,
                DocumentImage.ocr_text.is_not(None),
            )
            .scalar_subquery()
        )
        query = query.order_by(
            (func.ts_rank(metadata_vector, tsquery) + func.coalesce(ocr_rank, 0)).desc(),
            Document.id.asc(),
        )
    elif params.sort == "year_from":
        query = query.order_by(Document.year_from.asc().nulls_last(), Document.id.asc())
    elif params.sort == "year_newest":
        # A date range's latest known year determines its place; fully undated
        # documents remain at the end, with a stable tie-break for pagination.
        query = query.order_by(
            func.coalesce(Document.year_to, Document.year_from).desc().nulls_last(),
            Document.id.asc(),
        )
    elif params.sort == "created_at":
        query = query.order_by(Document.created_at.desc(), Document.id.desc())
    else:
        query = query.order_by(Document.reference.asc(), Document.id.asc())

    documents = db.scalars(
        query.offset((params.page - 1) * params.page_size).limit(params.page_size)
    ).all()
    items = []
    for document in documents:
        image_count = db.scalar(
            select(func.count()).select_from(DocumentImage).where(
                DocumentImage.document_id == document.id
            )
        ) or 0
        thumbnail_page = db.execute(
            select(DocumentImage.id, DocumentImage.image_key)
            .where(DocumentImage.document_id == document.id)
            .order_by(DocumentImage.position.asc(), DocumentImage.id.asc())
            .limit(1)
        ).first()
        ocr_status = db.scalar(
            select(OcrJob.status)
            .where(OcrJob.document_id == document.id)
            .order_by(OcrJob.created_at.desc(), OcrJob.id.desc())
            .limit(1)
        )
        location_rows = db.execute(
            select(Location.name, Location.modern_name)
            .join(DocumentLocation, DocumentLocation.location_id == Location.id)
            .where(DocumentLocation.document_id == document.id, Location.deleted_at.is_(None))
            .order_by(Location.name.asc())
        ).all()
        locations = [row.name for row in location_rows]
        snippet = None
        metadata_match = None
        match_source = None
        metadata_snippet = None
        if tsquery is not None:
            metadata_found = bool(db.scalar(
                select(matches_metadata).where(Document.id == document.id)
            ))
            ocr_found = bool(db.scalar(
                select(matches_ocr).where(Document.id == document.id)
            ))
            match_source = "metadata" if metadata_found else "ocr" if ocr_found else None
            snippet = db.scalar(
                select(func.ts_headline("simple", DocumentImage.ocr_text, tsquery))
                .where(
                    DocumentImage.document_id == document.id,
                    DocumentImage.ocr_text.is_not(None),
                    func.to_tsvector("simple", DocumentImage.ocr_text).op("@@")(tsquery),
                )
                .order_by(DocumentImage.position.asc())
                .limit(1)
            )
            if metadata_found:
                metadata_snippet = db.scalar(
                    select(func.ts_headline("simple", _metadata_text(document.id), tsquery))
                    .where(Document.id == document.id)
                )
            if snippet is None:
                snippet = metadata_snippet
            if snippet:
                snippet = snippet.replace("<b>", "").replace("</b>", "")

            field_matches = {
                "Reference": func.to_tsvector("simple", Document.reference).op("@@")(tsquery),
                "Author": func.to_tsvector(
                    "simple", func.array_to_string(Document.authors, " ")
                ).op("@@")(tsquery),
                "Subject": func.to_tsvector(
                    "simple", func.array_to_string(Document.subjects, " ")
                ).op("@@")(tsquery),
                "Keyword": func.to_tsvector(
                    "simple", func.array_to_string(Document.keywords, " ")
                ).op("@@")(tsquery),
                "Year": func.to_tsvector(
                    "simple", func.concat_ws(
                        " ", func.cast(Document.year_from, String), func.cast(Document.year_to, String)
                    )
                ).op("@@")(tsquery),
                "Summary": func.to_tsvector("simple", func.coalesce(Document.summary, "")).op("@@")(tsquery),
                "Location": func.to_tsvector("simple", func.coalesce(_location_names(document.id), "")).op("@@")(tsquery),
            }
            match_row = db.execute(
                select(*(expression.label(field) for field, expression in field_matches.items()))
                .where(Document.id == document.id)
            ).mappings().one()
            field_values = {
                "Reference": document.reference,
                "Author": ", ".join(document.authors or []),
                "Subject": ", ".join(document.subjects or []),
                "Keyword": ", ".join(document.keywords or []),
                "Year": "–".join(str(year) for year in (document.year_from, document.year_to) if year is not None),
                "Summary": document.summary or "",
                "Location": ", ".join(locations),
            }
            for field, values in (("Author", document.authors or []), ("Subject", document.subjects or []),
                                  ("Keyword", document.keywords or [])):
                matched_values = [
                    value for value in values
                    if db.scalar(
                        select(func.to_tsvector("simple", value).op("@@")(tsquery))
                    )
                ]
                if matched_values:
                    field_values[field] = ", ".join(matched_values)
            matched_location_names = []
            for location in location_rows:
                for name in (location.name, location.modern_name):
                    if name and db.scalar(
                        select(func.to_tsvector("simple", name).op("@@")(tsquery))
                    ):
                        matched_location_names.append(name)
            if matched_location_names:
                field_values["Location"] = ", ".join(dict.fromkeys(matched_location_names))
            metadata_match = next((
                {"field": field, "value": field_values[field]}
                for field in field_matches
                if match_row[field] and field_values[field]
            ), None)
            if metadata_found and metadata_match is None:
                metadata_match = {
                    "field": "Metadata",
                    "value": (metadata_snippet or "").replace("<b>", "").replace("</b>", ""),
                }

        items.append({
            "id": document.id,
            "reference": document.reference,
            "authors": document.authors or [],
            "subjects": document.subjects or [],
            "year_from": document.year_from,
            "year_to": document.year_to,
            "locations": locations,
            "summary": document.summary,
            "keywords": document.keywords or [],
            "page_count": image_count,
            "thumbnail_url": (
                f"/api/documents/{document.id}/images/{thumbnail_page.id}/file?variant=thumbnail&v={sha256(thumbnail_page.image_key.encode()).hexdigest()[:12]}"
                if thumbnail_page is not None else None
            ),
            "ocr_status": ocr_status,
            "snippet": snippet,
            "match_source": match_source,
            "metadata_match": metadata_match,
        })
    return {"items": items, "total": total, "page": params.page, "page_size": params.page_size}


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


def get_searchable_pdf(db: Session, document_id: int) -> Path | None:
    # Only a live document with a published OCR result can be downloaded.
    document = db.scalar(select(Document).where(
        Document.id == document_id, Document.deleted_at.is_(None)
    ))
    if document is None or not document.ocr_pdf_key:
        return None

    # A stored key must stay inside this document's OCR folder, even if the database is corrupted.
    key = PurePosixPath(document.ocr_pdf_key)
    if (key.is_absolute() or len(key.parts) != 3 or
            key.parts[:2] != ("ocr", str(document_id)) or key.suffix.lower() != ".pdf" or
            "\\" in document.ocr_pdf_key):
        return None
    try:
        return media.derivative_path(document.ocr_pdf_key)
    except MediaError as exc:
        if exc.status_code == 404:
            return None
        raise
