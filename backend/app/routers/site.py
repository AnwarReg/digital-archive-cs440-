"""Public/private visibility toggle for the archive, and the homepage text editors can change."""

from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, StrictBool
from sqlalchemy.orm import Session

from app.auth import ArchiveUser, require_user
from app.db import get_db
from app.models.site_config import SiteConfig
from app.services import home_text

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
    """Public: the homepage pieces an editor changed. Missing pieces show the original text."""
    texts: dict[str, str]


class HomeTextOut(HomeTextRead):
    updated_by: str | None
    updated_at: datetime | None


class HomeTextUpdate(BaseModel):
    # The full set of changed pieces; anything not sent goes back to the original text.
    texts: dict[str, str]


def _home_out(config: SiteConfig) -> HomeTextOut:
    return HomeTextOut(texts=config.home_text or {}, updated_by=config.home_updated_by, updated_at=config.home_updated_at)


@router.get("/site/home", response_model=HomeTextRead)
def get_home_text(db: Session = Depends(get_db)):
    """Public endpoint: homepage text changed by editors (never their emails)."""
    return HomeTextRead(texts=_get_or_create_config(db).home_text or {})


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
