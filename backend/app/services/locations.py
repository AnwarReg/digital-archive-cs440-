from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import Document, DocumentLocation, Location, LocationImage
from app.schemas.location import LocationCreate, LocationDetail, LocationDocumentRead, LocationImageRead, LocationPatch, LocationRead
from app.services.location_images import image_url


class DuplicateLocationName(Exception):
    pass


class LocationNotFound(Exception):
    pass


def _commit_location(db: Session) -> None:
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


def create_location(db: Session, payload: LocationCreate) -> Location:
    location = Location(**payload.model_dump())
    db.add(location)
    _commit_location(db)
    db.refresh(location)
    return location


def _lock_location(db: Session, location_id: int) -> Location:
    # Only the location is locked: no document writes or reversed parent lock order.
    location = db.scalar(select(Location).where(
        Location.id == location_id, Location.deleted_at.is_(None)
    ).with_for_update().execution_options(populate_existing=True))
    if location is None:
        raise LocationNotFound
    return location


def update_location(db: Session, location_id: int, payload: LocationPatch) -> LocationDetail:
    location = _lock_location(db, location_id)
    changes = payload.model_dump(exclude_unset=True)
    for field, value in changes.items():
        setattr(location, field, value)
    if changes:
        location.updated_at = func.clock_timestamp()
    _commit_location(db)
    response = get_location(db, location_id)
    if response is None:
        raise LocationNotFound
    return response


def delete_location(db: Session, location_id: int) -> None:
    location = _lock_location(db, location_id)
    location.deleted_at = func.clock_timestamp()
    location.updated_at = func.clock_timestamp()
    _commit_location(db)


def list_locations(db: Session, has_coordinates: bool = False, document_id: int | None = None) -> list[LocationRead]:
    query = select(Location).where(Location.deleted_at.is_(None))
    if document_id is not None:
        query = query.where(select(DocumentLocation.document_id).join(
            Document, Document.id == DocumentLocation.document_id
        ).where(DocumentLocation.location_id == Location.id,
                Document.id == document_id, Document.deleted_at.is_(None)).exists())
    if has_coordinates:
        query = query.where(Location.latitude.is_not(None), Location.longitude.is_not(None))
    locations = list(db.scalars(query.order_by(Location.name, Location.id)))
    # One query for all first photos avoids a per-location query on list/map views.
    first_images = {location_id: (image_id, thumbnail_key) for location_id, image_id, thumbnail_key in db.execute(
        select(LocationImage.location_id, LocationImage.id, LocationImage.thumbnail_key)
        .distinct(LocationImage.location_id)
        .order_by(LocationImage.location_id, LocationImage.position, LocationImage.id)).all()}
    counts = dict(db.execute(select(DocumentLocation.location_id, func.count())
        .join(Document, Document.id == DocumentLocation.document_id)
        .where(Document.deleted_at.is_(None))
        .group_by(DocumentLocation.location_id)).all())
    result = []
    for location in locations:
        public = LocationRead.model_validate(location)
        public.document_count = counts.get(location.id, 0)
        first_image = first_images.get(location.id)
        if first_image is not None:
            image_id, thumbnail_key = first_image
            public.thumbnail = image_url(location.id, image_id, "thumbnail", thumbnail_key)
        result.append(public)
    return result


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
        # Keep storage paths private while supplying a new URL for changed pixels.
        public_images.append(LocationImageRead(
            id=image.id, position=image.position, caption=image.caption,
            image_url=image_url(location_id, image.id, "full", image.image_key),
            thumbnail_url=image_url(location_id, image.id, "thumbnail", image.thumbnail_key),
        ))
    documents = list(db.scalars(select(Document).join(
        DocumentLocation, DocumentLocation.document_id == Document.id
    ).where(
        DocumentLocation.location_id == location_id, Document.deleted_at.is_(None)
    ).order_by(Document.reference, Document.id)))
    public = LocationRead.model_validate(location)
    public.document_count = len(documents)
    if public_images:
        public.thumbnail = public_images[0].thumbnail_url
    return LocationDetail(
        **public.model_dump(),
        images=public_images,
        documents=[LocationDocumentRead.model_validate(document) for document in documents],
    )
