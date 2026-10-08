"""Distinct values used to build the archive search filters."""

from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Document, DocumentLocation, Location
from app.schemas.filter import FilterOptions

router = APIRouter(prefix="/filters", tags=["filters"])
DbSession = Annotated[Session, Depends(get_db)]


@router.get("", response_model=FilterOptions)
def get_filters(db: DbSession):
    live_documents = Document.deleted_at.is_(None)
    authors = db.scalars(
        select(func.unnest(Document.authors).label("value"))
        .where(live_documents)
        .distinct()
        .order_by("value")
    ).all()
    subjects = db.scalars(
        select(func.unnest(Document.subjects).label("value"))
        .where(live_documents)
        .distinct()
        .order_by("value")
    ).all()
    locations = db.execute(
        select(Location.id, Location.name)
        .join(DocumentLocation, DocumentLocation.location_id == Location.id)
        .join(Document, Document.id == DocumentLocation.document_id)
        .where(live_documents, Location.deleted_at.is_(None))
        .distinct()
        .order_by(Location.name.asc(), Location.id.asc())
    ).mappings().all()
    year_min, year_max = db.execute(
        select(
            func.min(func.coalesce(Document.year_from, Document.year_to)),
            func.max(func.coalesce(Document.year_to, Document.year_from)),
        ).where(live_documents)
    ).one()

    return {
        "authors": authors,
        "subjects": subjects,
        "locations": [dict(location) for location in locations],
        "year_min": year_min,
        "year_max": year_max,
    }
