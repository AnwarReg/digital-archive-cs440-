from datetime import datetime

from sqlalchemy import DateTime
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class SiteConfig(Base):
    __tablename__ = "site_config"

    id: Mapped[int] = mapped_column(primary_key=True)
    public_read: Mapped[bool] = mapped_column(server_default="false")
    updated_by: Mapped[str | None]
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Homepage text an editor changed, by piece (e.g. "hero_title"); pieces not listed show the
    # original text written in the site, so the homepage never goes blank.
    home_text: Mapped[dict] = mapped_column(JSONB, server_default="{}", default=dict)
    # Homepage pictures an editor replaced, by place ("hero", "footer") -> storage key; places not
    # listed show the site's own picture.
    home_images: Mapped[dict] = mapped_column(JSONB, server_default="{}", default=dict)
    home_updated_by: Mapped[str | None]
    home_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
