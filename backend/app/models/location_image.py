from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class LocationImage(Base):
    __tablename__ = "location_images"
    __table_args__ = (
        UniqueConstraint(
            "location_id", "position", name="uq_location_images_location_position"
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    location_id: Mapped[int] = mapped_column(
        ForeignKey("locations.id", ondelete="CASCADE"), index=True
    )
    position: Mapped[int]
    image_key: Mapped[str]
    thumbnail_key: Mapped[str]
    caption: Mapped[str | None]
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
