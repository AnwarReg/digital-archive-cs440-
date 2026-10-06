"""Archive service implementation based on the master architecture design.

Reference: docs/master-design.md and README.md (design/master-architecture)
"""

import math
from typing import Literal

from fastapi import HTTPException
from sqlalchemy import and_, case, desc, func, or_, select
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


def _generate_match_snippet(doc: Document, q: str | None = None) -> str:
    """Generate match snippet highlighting query matches when q is present."""
    if not q or not q.strip():
        parts = []
        if doc.authors:
            parts.append(f"Authors: {', '.join(doc.authors)}")
        if doc.subjects:
            parts.append(f"Subjects: {', '.join(doc.subjects)}")
        if doc.year_from or doc.year_to:
            years = f"{doc.year_from or ''}–{doc.year_to or ''}".strip("–")
            parts.append(f"Date: {years}")
        return " | ".join(parts) if parts else f"Archival document {doc.reference}"

    term = q.strip().lower()
    matches = []

    # Check reference match
    if term in (doc.reference or "").lower():
        matches.append(f"Reference: {doc.reference}")

    # Check authors match
    matching_authors = [a for a in (doc.authors or []) if term in a.lower()]
    if matching_authors:
        matches.append(f"Author: {', '.join(matching_authors)}")

    # Check subjects match
    matching_subjects = [s for s in (doc.subjects or []) if term in s.lower()]
    if matching_subjects:
        matches.append(f"Subject: {', '.join(matching_subjects)}")

    if matches:
        return " · ".join(matches)
    return f"Archival record {doc.reference}"


def _doc_to_page_summary(doc: Document, q: str | None = None) -> PageSummary:
    return PageSummary(
        id=str(doc.id),
        file=doc.reference,
        document=doc.reference,
        reference=doc.reference,
        position=1,
        pageCount=1,
        authors=doc.authors or [],
        subjects=doc.subjects or [],
        location=None,  # Location metadata not in current collection schema
        year_from=doc.year_from,
        year_to=doc.year_to,
        description=", ".join(doc.subjects) if doc.subjects else None,
        snippet=_generate_match_snippet(doc, q),
        thumbnail=f"/api/pages/{doc.id}/image?variant=thumbnail",
    )


def search_pages(db: Session, params: SearchParams) -> SearchResults:
    """Search and browse archival documents per master-design.md section 5.

    - Omit q to browse pages; with q, find matching records.
    - Filters: file (reference), author, subject, location, year range (from/to).
    - Sort values: reference (default), oldest, newest, relevance.
    """
    query = select(Document).where(Document.deleted_at.is_(None))

    # Text query (q): search across reference, authors array, and subjects array
    if params.q and params.q.strip():
        term = f"%{params.q.strip()}%"
        query = query.where(
            or_(
                Document.reference.ilike(term),
                func.array_to_string(Document.authors, " ").ilike(term),
                func.array_to_string(Document.subjects, " ").ilike(term),
            )
        )

    # File filter: exact or prefix match against archival reference
    if params.file and params.file.strip():
        query = query.where(Document.reference.ilike(f"%{params.file.strip()}%"))

    # Author filter: match within authors array
    if params.author and params.author.strip():
        query = query.where(
            func.array_to_string(Document.authors, " ").ilike(f"%{params.author.strip()}%")
        )

    # Subject filter: match within subjects array
    if params.subject and params.subject.strip():
        query = query.where(
            func.array_to_string(Document.subjects, " ").ilike(f"%{params.subject.strip()}%")
        )

    # Location filter: per master-design.md, collection has no location metadata yet
    if params.location and params.location.strip():
        # Matching location is currently impossible since no documents have locations
        query = query.where(Document.id == -1)

    # Year range filters exclude documents that only touch either boundary.
    if params.from_ is not None:
        query = query.where(
            or_(
                Document.year_to > params.from_,
                and_(Document.year_to.is_(None), Document.year_from > params.from_),
            )
        )
    if params.to is not None:
        query = query.where(
            or_(
                Document.year_from < params.to,
                and_(Document.year_from.is_(None), Document.year_to < params.to),
            )
        )

    # Sorting
    if params.sort == "oldest":
        query = query.order_by(Document.year_from.asc().nulls_last(), Document.id.asc())
    elif params.sort == "newest":
        query = query.order_by(Document.year_from.desc().nulls_last(), Document.id.desc())
    elif params.sort == "relevance" and params.q and params.q.strip():
        # Score relevance: exact reference match > prefix reference match > author/subject match
        term_exact = params.q.strip()
        term_pattern = f"%{term_exact}%"
        relevance_score = case(
            (Document.reference.ilike(term_exact), 10),
            (Document.reference.ilike(f"{term_exact}%"), 8),
            (func.array_to_string(Document.authors, " ").ilike(term_pattern), 6),
            (func.array_to_string(Document.subjects, " ").ilike(term_pattern), 4),
            else_=1,
        )
        query = query.order_by(relevance_score.desc(), Document.reference.asc(), Document.id.asc())
    else:  # "reference" (default) or browse without q
        query = query.order_by(Document.reference.asc(), Document.id.asc())

    # Total count
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    page_count = math.ceil(total / params.page_size) if total > 0 else 0

    # Pagination
    offset = (params.page - 1) * params.page_size
    results = db.scalars(query.offset(offset).limit(params.page_size)).all()

    items = [_doc_to_page_summary(doc, params.q) for doc in results]

    return SearchResults(
        items=items,
        total=total,
        page=params.page,
        pageCount=page_count,
    )


def get_filters(db: Session) -> FilterOptions:
    """Return sorted distinct available values for supported dropdowns.

    Per master-design.md section 5: 'The PDF proposes file, author, location,
    and subject; do not invent a location list if the collection has no location metadata.'
    """
    docs = db.scalars(select(Document).where(Document.deleted_at.is_(None))).all()

    files = sorted({d.reference for d in docs if d.reference and d.reference.strip()})
    authors = sorted({a.strip() for d in docs if d.authors for a in d.authors if a and a.strip()})
    subjects = sorted({s.strip() for d in docs if d.subjects for s in d.subjects if s and s.strip()})

    return FilterOptions(
        file=files,
        author=authors,
        location=[],  # Empty list per design spec: collection has no location records yet
        subject=subjects,
    )


def list_documents(db: Session, page: int, page_size: int) -> FileResults:
    """Return paginated book/archival file cards per master-design.md section 5."""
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
            name=f"{doc.reference} — {', '.join(doc.authors)}" if doc.authors else doc.reference,
            description=", ".join(doc.subjects) if doc.subjects else None,
            pageCount=1,
            thumbnail=f"/api/pages/{doc.id}/image?variant=thumbnail",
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
    """Return page detail with navigation context per master-design.md section 5."""
    try:
        doc_id = int(page_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Page not found")

    doc = db.get(Document, doc_id)
    if doc is None or doc.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Page not found")

    # Determine previous and next active document IDs for sequential navigation
    prev_doc = db.scalars(
        select(Document)
        .where(Document.deleted_at.is_(None), Document.id < doc.id)
        .order_by(Document.id.desc())
        .limit(1)
    ).first()
    next_doc = db.scalars(
        select(Document)
        .where(Document.deleted_at.is_(None), Document.id > doc.id)
        .order_by(Document.id.asc())
        .limit(1)
    ).first()

    summary = _doc_to_page_summary(doc)
    return PageDetail(
        **summary.model_dump(),
        text=summary.snippet,
        transcriptionStatus="available",
        image=f"/api/pages/{doc.id}/image?variant=full",
        previousPageId=str(prev_doc.id) if prev_doc else None,
        nextPageId=str(next_doc.id) if next_doc else None,
    )


def get_image(page_id: str, variant: Literal["full", "thumbnail"] = "full"):
    raise HTTPException(status_code=404, detail="Scan image not available yet")
