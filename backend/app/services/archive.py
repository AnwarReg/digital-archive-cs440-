"""Archive service implementation connecting search and filters to PostgreSQL."""

import math
from typing import Literal

from fastapi import HTTPException
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.models import Document
from app.schemas.archive import (
    ArchiveFile,
    FileResults,
    FilterOptions,
    PageDetail,
    PageSummary,
    SearchParams,
    SearchResults,
)


class ArchiveNotImplementedError(Exception):
    pass


def _doc_to_page_summary(doc: Document) -> PageSummary:
    authors_str = ", ".join(doc.authors) if doc.authors else ""
    snippet = f"Archival document {doc.reference}"
    if authors_str:
        snippet += f" by {authors_str}"
    if doc.subjects:
        snippet += f" (Subjects: {', '.join(doc.subjects)})"

    return PageSummary(
        id=str(doc.id),
        file=doc.reference,
        document=doc.reference,
        reference=doc.reference,
        position=1,
        pageCount=1,
        authors=doc.authors or [],
        subjects=doc.subjects or [],
        location=None,
        year_from=doc.year_from,
        year_to=doc.year_to,
        description=None,
        snippet=snippet,
        thumbnail=None,
    )


def search_pages(db: Session, params: SearchParams) -> SearchResults:
    query = select(Document).where(Document.deleted_at.is_(None))

    # Text query (q): search in reference, authors, and subjects
    if params.q and params.q.strip():
        term = f"%{params.q.strip()}%"
        query = query.where(
            or_(
                Document.reference.ilike(term),
                func.array_to_string(Document.authors, " ").ilike(term),
                func.array_to_string(Document.subjects, " ").ilike(term),
            )
        )

    # File filter
    if params.file and params.file.strip():
        query = query.where(Document.reference.ilike(f"%{params.file.strip()}%"))

    # Author filter
    if params.author and params.author.strip():
        query = query.where(func.array_to_string(Document.authors, " ").ilike(f"%{params.author.strip()}%"))

    # Subject filter
    if params.subject and params.subject.strip():
        query = query.where(func.array_to_string(Document.subjects, " ").ilike(f"%{params.subject.strip()}%"))

    # Year range filters
    if params.from_ is not None:
        query = query.where(
            or_(
                Document.year_to >= params.from_,
                and_(Document.year_to.is_(None), Document.year_from >= params.from_),
            )
        )
    if params.to is not None:
        query = query.where(
            or_(
                Document.year_from <= params.to,
                and_(Document.year_from.is_(None), Document.year_to <= params.to),
            )
        )

    # Sorting
    if params.sort == "oldest":
        query = query.order_by(Document.year_from.asc().nulls_last(), Document.id.asc())
    elif params.sort == "newest":
        query = query.order_by(Document.year_from.desc().nulls_last(), Document.id.desc())
    else:  # reference or relevance
        query = query.order_by(Document.reference.asc(), Document.id.asc())

    # Total count
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    page_count = math.ceil(total / params.page_size) if total > 0 else 0

    # Pagination
    offset = (params.page - 1) * params.page_size
    results = db.scalars(query.offset(offset).limit(params.page_size)).all()

    items = [_doc_to_page_summary(doc) for doc in results]

    return SearchResults(
        items=items,
        total=total,
        page=params.page,
        pageCount=page_count,
    )


def get_filters(db: Session) -> FilterOptions:
    docs = db.scalars(select(Document).where(Document.deleted_at.is_(None))).all()

    files = sorted({d.reference for d in docs if d.reference})
    authors = sorted({a for d in docs if d.authors for a in d.authors if a})
    subjects = sorted({s for d in docs if d.subjects for s in d.subjects if s})

    return FilterOptions(
        file=files,
        author=authors,
        location=[],
        subject=subjects,
    )


def list_documents(db: Session, page: int, page_size: int) -> FileResults:
    query = select(Document).where(Document.deleted_at.is_(None)).order_by(Document.reference.asc())
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    page_count = math.ceil(total / page_size) if total > 0 else 0
    offset = (page - 1) * page_size
    results = db.scalars(query.offset(offset).limit(page_size)).all()

    items = [
        ArchiveFile(
            id=str(doc.id),
            reference=doc.reference,
            years=f"{doc.year_from or ''}–{doc.year_to or ''}".strip("–") or None,
            name=doc.reference,
            description=", ".join(doc.subjects) if doc.subjects else None,
            pageCount=1,
            thumbnail=None,
        )
        for doc in results
    ]

    return FileResults(
        items=items,
        total=total,
        page=page,
        pageCount=page_count,
    )


def get_page(db: Session, page_id: str) -> PageDetail:
    try:
        doc_id = int(page_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Page not found")

    doc = db.get(Document, doc_id)
    if doc is None or doc.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Page not found")

    summary = _doc_to_page_summary(doc)
    return PageDetail(
        **summary.model_dump(),
        text=summary.snippet,
        transcriptionStatus="available",
        image=None,
        previousPageId=None,
        nextPageId=None,
    )


def get_image(page_id: str, variant: Literal["full", "thumbnail"] = "full"):
    raise HTTPException(status_code=404, detail="Scan image not available yet")
