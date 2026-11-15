from datetime import datetime

from sqlalchemy import DateTime, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class SiteConfig(Base):
    __tablename__ = "site_config"

    id: Mapped[int] = mapped_column(primary_key=True)
    public_read: Mapped[bool] = mapped_column(server_default="false")
    updated_by: Mapped[str | None]
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
