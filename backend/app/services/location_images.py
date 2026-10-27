"""Location photo persistence; no OCR jobs or original-file retention."""
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import BinaryIO
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import Location, LocationImage
from app.schemas.location import LocationImageUpdate, LocationImageUploadRead
from app.services import media


def live_location(db: Session, location_id: int) -> Location:
    location = db.get(Location, location_id)
    if location is None or location.deleted_at is not None:
        raise media.MediaError(404, "Location not found")
    return location


def _lock_live_location(db: Session, location_id: int) -> Location:
    location = db.scalar(select(Location).where(
        Location.id == location_id, Location.deleted_at.is_(None)
    ).with_for_update().execution_options(populate_existing=True))
    if location is None:
        raise media.MediaError(404, "Location not found")
    return location


def public_image(image: LocationImage) -> LocationImageUploadRead:
    url = f"/api/locations/{image.location_id}/images/{image.id}/file"
    return LocationImageUploadRead(
        id=image.id, location_id=image.location_id, position=image.position,
        caption=image.caption, created_at=image.created_at,
        image_url=f"{url}?variant=full", thumbnail_url=f"{url}?variant=thumbnail",
    )


def upload_image(db: Session, location_id: int, stream: BinaryIO,
                 content_type: str | None, position: int, caption: str | None) -> LocationImageUploadRead:
    _lock_live_location(db, location_id)
    root = media.storage_root()
    decoded = media.decode_photo(stream, content_type)
    base = root / "locations" / str(location_id)
    destination = base / uuid4().hex
    finalized = False
    try:
        base.mkdir(parents=True, exist_ok=True)
        # Staging on the same filesystem permits an atomic directory rename.
        with TemporaryDirectory(prefix=".upload-", dir=base) as staging:
            staged = Path(staging)
            media.save_derivatives(decoded, staged / "full.jpg", staged / "thumbnail.jpg")
            image = LocationImage(
                location_id=location_id, position=position, caption=caption,
                image_key=str((destination / "full.jpg").relative_to(root)),
                thumbnail_key=str((destination / "thumbnail.jpg").relative_to(root)),
            )
            db.add(image)
            db.flush()  # Enforce uniqueness before finalizing any files.
            response = public_image(image)  # Read server defaults before commit.
            staged.rename(destination)
            finalized = True
            db.commit()
            return response
    except Exception as exc:
        try:
            db.rollback()
        finally:
            if finalized:
                shutil.rmtree(destination)
        if isinstance(exc, IntegrityError) and (
            getattr(exc.orig, "sqlstate", None) == "23505"
            and getattr(getattr(exc.orig, "diag", None), "constraint_name", None)
            == "uq_location_images_location_position"
        ):
            raise media.MediaError(409, "Position is already taken for this location") from exc
        raise
    finally:
        decoded.close()


def get_image_file(db: Session, location_id: int, image_id: int, variant: str) -> Path:
    live_location(db, location_id)
    image = db.scalar(select(LocationImage).where(
        LocationImage.id == image_id, LocationImage.location_id == location_id,
    ))
    if image is None:
        raise media.MediaError(404, "Image not found")
    return media.derivative_path(image.thumbnail_key if variant == "thumbnail" else image.image_key)


def update_image(db: Session, location_id: int, image_id: int,
                 data: LocationImageUpdate) -> LocationImageUploadRead:
    _lock_live_location(db, location_id)
    image = db.scalar(select(LocationImage).where(
        LocationImage.id == image_id, LocationImage.location_id == location_id,
    ).with_for_update())
    if image is None:
        raise media.MediaError(404, "Image not found")

    if "position" in data.model_fields_set and data.position is not None:
        image.position = data.position
    if "caption" in data.model_fields_set:
        image.caption = data.caption

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        detail = str(exc.orig)
        constraint = getattr(getattr(exc.orig, "diag", None), "constraint_name", None)
        if (getattr(exc.orig, "sqlstate", None) == "23505"
                and constraint == "uq_location_images_location_position") or (
                "uq_location_images_location_position" in detail
                or "location_images.location_id, location_images.position" in detail):
            raise media.MediaError(409, f"Position {data.position} is already taken for this location") from exc
        raise
    db.refresh(image)
    return public_image(image)


def delete_image(db: Session, location_id: int, image_id: int) -> None:
    _lock_live_location(db, location_id)
    image = db.scalar(select(LocationImage).where(
        LocationImage.id == image_id, LocationImage.location_id == location_id,
    ).with_for_update())
    if image is None:
        raise media.MediaError(404, "Image not found")

    keys = (image.image_key, image.thumbnail_key)
    db.delete(image)
    db.commit()

    root = media.storage_root()
    for key in keys:
        path = (root / key).resolve()
        if not Path(key).is_absolute() and path.is_relative_to(root):
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass  # The row is gone; leftover files can be reconciled separately.
