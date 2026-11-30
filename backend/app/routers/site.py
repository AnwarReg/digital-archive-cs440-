"""Public/private visibility toggle for the archive, and the homepage text and pictures editors can change."""

from datetime import datetime, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, StrictBool
from sqlalchemy.orm import Session

from app.auth import ArchiveUser, require_user
from app.db import get_db
from app.models.site_config import SiteConfig
from app.services import home_images, home_text

router = APIRouter()


class SiteRead(BaseModel):
    """Lean public response — only the flag anonymous callers need."""
    public_read: bool


class SiteOut(BaseModel):
    """Full response including audit fields — for editors only."""
    public_read: bool
    updated_by: str | None
    updated_at: datetime | None


class SitePatch(BaseModel):
    public_read: StrictBool


def _get_or_create_config(db: Session) -> SiteConfig:
    """Return the single site config row, creating it with defaults if missing."""
    config = db.query(SiteConfig).first()
    if config is None:
        config = SiteConfig(public_read=False, updated_by=None, updated_at=None)
        db.add(config)
        db.flush()
    return config


@router.get("/site", response_model=SiteRead)
def get_site(db: Session = Depends(get_db)):
    """Public endpoint: returns whether the archive is open to unauthenticated readers."""
    config = _get_or_create_config(db)
    return SiteRead(public_read=config.public_read)


@router.get("/site/config", response_model=SiteOut)
def get_site_config(
    user: Annotated[ArchiveUser, Depends(require_user)],
    db: Session = Depends(get_db),
):
    """Editor-only endpoint: returns full site config including audit fields."""
    config = _get_or_create_config(db)
    return SiteOut(
        public_read=config.public_read,
        updated_by=config.updated_by,
        updated_at=config.updated_at,
    )


@router.patch("/site", response_model=SiteOut)
def patch_site(
    body: SitePatch,
    user: Annotated[ArchiveUser, Depends(require_user)],
    db: Session = Depends(get_db),
):
    """Editor-only endpoint: update the public/private visibility of the archive."""
    config = _get_or_create_config(db)
    config.public_read = body.public_read
    config.updated_by = user.email
    config.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(config)
    return SiteOut(
        public_read=config.public_read,
        updated_by=config.updated_by,
        updated_at=config.updated_at,
    )


class HomeTextRead(BaseModel):
    """Public: the homepage pieces an editor changed. Missing pieces show the original text,
    and missing pictures the site's own picture."""
    texts: dict[str, str]
    images: dict[str, str] = {}


class HomeTextOut(HomeTextRead):
    updated_by: str | None
    updated_at: datetime | None


class HomeTextUpdate(BaseModel):
    # The full set of changed pieces; anything not sent goes back to the original text.
    texts: dict[str, str]


def _home_out(config: SiteConfig) -> HomeTextOut:
    return HomeTextOut(texts=config.home_text or {}, images=home_images.urls(config.home_images or {}),
                       updated_by=config.home_updated_by, updated_at=config.home_updated_at)


@router.get("/site/home", response_model=HomeTextRead)
def get_home_text(db: Session = Depends(get_db)):
    """Public endpoint: homepage text changed by editors (never their emails)."""
    config = _get_or_create_config(db)
    return HomeTextRead(texts=config.home_text or {}, images=home_images.urls(config.home_images or {}))


@router.get("/site/home/config", response_model=HomeTextOut)
def get_home_text_config(user: Annotated[ArchiveUser, Depends(require_user)], db: Session = Depends(get_db)):
    """Editor-only endpoint: homepage text with who changed it last."""
    return _home_out(_get_or_create_config(db))


@router.put("/site/home", response_model=HomeTextOut)
def put_home_text(body: HomeTextUpdate, user: Annotated[ArchiveUser, Depends(require_user)], db: Session = Depends(get_db)):
    """Editor-only endpoint: replace the changed homepage pieces."""
    try:
        texts = home_text.clean(body.texts)
    except ValueError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(error)) from error
    config = _get_or_create_config(db)
    config.home_text = texts
    config.home_updated_by = user.email
    config.home_updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(config)
    return _home_out(config)


HomeImageSlot = Literal["hero", "footer"]


@router.get("/site/home/images/{slot}")
def get_home_image(slot: HomeImageSlot, db: Session = Depends(get_db)):
    """Public endpoint: a homepage picture an editor uploaded."""
    key = (_get_or_create_config(db).home_images or {}).get(slot)
    if not key:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="This picture has not been replaced")
    # The address carries a version that changes with each upload, so browsers may keep it.
    return FileResponse(home_images.file_path(key), media_type="image/jpeg",
                        headers={"Cache-Control": "public, max-age=31536000, immutable"})


def _set_home_image(db: Session, user: ArchiveUser, slot: str, key: str | None) -> HomeTextOut:
    config = _get_or_create_config(db)
    images = dict(config.home_images or {})
    previous = images.pop(slot, None)
    if key:
        images[slot] = key
    config.home_images = images
    config.home_updated_by = user.email
    config.home_updated_at = datetime.now(timezone.utc)
    try:
        db.commit()
    except Exception:
        db.rollback()
        home_images.forget(key)
        raise
    db.refresh(config)
    home_images.forget(previous)
    return _home_out(config)


@router.put("/site/home/images/{slot}", response_model=HomeTextOut)
def put_home_image(slot: HomeImageSlot, user: Annotated[ArchiveUser, Depends(require_user)],
                   file: UploadFile = File(...), db: Session = Depends(get_db)):
    """Editor-only endpoint: replace a homepage picture (JPEG or PNG)."""
    return _set_home_image(db, user, slot, home_images.store(file, slot))


@router.delete("/site/home/images/{slot}", response_model=HomeTextOut)
def delete_home_image(slot: HomeImageSlot, user: Annotated[ArchiveUser, Depends(require_user)],
                      db: Session = Depends(get_db)):
    """Editor-only endpoint: put the site's own picture back."""
    return _set_home_image(db, user, slot, None)
