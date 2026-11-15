"""Public/private visibility toggle for the archive."""

from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel, StrictBool
from sqlalchemy.orm import Session

from app.auth import ArchiveUser, require_user
from app.db import get_db
from app.models.site_config import SiteConfig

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
