from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import Location
from app.schemas.location import LocationCreate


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
