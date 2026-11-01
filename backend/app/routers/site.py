from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.db import get_db
from app.models.site_config import SiteConfig

router = APIRouter(prefix="/site", tags=["site"])


class SiteRead(BaseModel):
    public_read: bool


def _get_or_create_config(db: Session) -> SiteConfig:
    config = db.query(SiteConfig).first()
    if config is None:
        config = SiteConfig(public_read=False)
        db.add(config)
        db.flush()
    return config


@router.get("", response_model=SiteRead)
def get_site(db: Session = Depends(get_db)):
    """Public endpoint: returns whether the archive is open to unauthenticated readers."""
    config = _get_or_create_config(db)
    return SiteRead(public_read=config.public_read)
