from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import Document, DocumentLocation, Location, LocationImage
from app.schemas.location import LocationCreate, LocationDetail, LocationDocumentRead, LocationImageRead, LocationRead


class DuplicateLocationName(Exception):
    pass


def create_location(db: Session, payload: LocationCreate) -> Location:
    location = Location(**payload.model_dump())
    db.add(location)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        if (
            getattr(exc.orig, "sqlstate", None) == "23505"
            and getattr(getattr(exc.orig, "diag", None), "constraint_name", None)
            == "uq_locations_name"
        ):
            raise DuplicateLocationName from exc
        raise
    db.refresh(location)
    return location


def list_locations(db: Session, has_coordinates: bool = False) -> list[Location]:
    query = select(Location).where(Location.deleted_at.is_(None))
    if has_coordinates:
        query = query.where(Location.latitude.is_not(None), Location.longitude.is_not(None))
    return list(db.scalars(query.order_by(Location.name, Location.id)))


def get_location(db: Session, location_id: int) -> LocationDetail | None:
    location = db.scalar(select(Location).where(
        Location.id == location_id, Location.deleted_at.is_(None)
    ))
    if location is None:
        return None

    # Separate collection queries avoid an images x documents cross product.
    images = db.scalars(select(LocationImage).where(
        LocationImage.location_id == location_id
    ).order_by(LocationImage.position, LocationImage.id))
    public_images = []
    for image in images:
        # ID-only route contract specified by #36; never derive URLs from keys.
        url = f"/api/locations/{location_id}/images/{image.id}/file"
        public_images.append(LocationImageRead(
            id=image.id, position=image.position, caption=image.caption,
            image_url=f"{url}?variant=full", thumbnail_url=f"{url}?variant=thumbnail",
        ))
    documents = db.scalars(select(Document).join(
        DocumentLocation, DocumentLocation.document_id == Document.id
    ).where(
        DocumentLocation.location_id == location_id, Document.deleted_at.is_(None)
    ).order_by(Document.reference, Document.id))
    return LocationDetail(
        **LocationRead.model_validate(location).model_dump(),
        images=public_images,
        documents=[LocationDocumentRead.model_validate(document) for document in documents],
    )
