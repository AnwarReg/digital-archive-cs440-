"""Association writes lock the live document, then the live location.

Lifecycle writers must follow the same parent order when locking both entities.
Locks are held through commit, including the document's editor metadata change.
"""

from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import Document, DocumentLocation, Location


class AssociationParentNotFound(Exception):
    pass


class DuplicateDocumentLocation(Exception):
    pass


def _lock_parents(db: Session, document_id: int, location_id: int) -> Document:
    document = db.scalar(select(Document).where(
        Document.id == document_id, Document.deleted_at.is_(None)
    ).with_for_update().execution_options(populate_existing=True))
    if document is None:
        raise AssociationParentNotFound("Document not found")
    location = db.scalar(select(Location).where(
        Location.id == location_id, Location.deleted_at.is_(None)
    ).with_for_update().execution_options(populate_existing=True))
    if location is None:
        raise AssociationParentNotFound("Location not found")
    return document


def _record_edit(document: Document, email: str) -> None:
    document.updated_by = email
    document.updated_at = func.clock_timestamp()


def link_location(db: Session, document_id: int, location_id: int, email: str) -> None:
    try:
        document = _lock_parents(db, document_id, location_id)
        db.add(DocumentLocation(document_id=document_id, location_id=location_id))
        db.flush()
        _record_edit(document, email)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        if (getattr(exc.orig, "sqlstate", None) == "23505"
                and getattr(getattr(exc.orig, "diag", None), "constraint_name", None)
                == "pk_document_locations"):
            raise DuplicateDocumentLocation from exc
        raise
    except Exception:
        db.rollback()
        raise


def unlink_location(db: Session, document_id: int, location_id: int, email: str) -> None:
    try:
        document = _lock_parents(db, document_id, location_id)
        result = db.execute(delete(DocumentLocation).where(
            DocumentLocation.document_id == document_id,
            DocumentLocation.location_id == location_id,
        ))
        if result.rowcount:
            _record_edit(document, email)
        db.commit()
    except Exception:
        db.rollback()
        raise
