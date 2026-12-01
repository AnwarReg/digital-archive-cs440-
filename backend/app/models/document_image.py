from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Text, UniqueConstraint, func, false
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class DocumentImage(Base):
    __tablename__ = "document_images"
    __table_args__ = (
        UniqueConstraint(
            "document_id", "filename", name="uq_document_images_document_filename"
        ),
        UniqueConstraint(
            "document_id", "position", name="uq_document_images_document_position"
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    document_id: Mapped[int] = mapped_column(
        ForeignKey("documents.id", ondelete="CASCADE"), index=True
    )
    filename: Mapped[str]
    position: Mapped[int]
    page_label: Mapped[str | None]
    original_key: Mapped[str]
    image_key: Mapped[str]
    thumbnail_key: Mapped[str]
    crop_box: Mapped[list[int] | None] = mapped_column(JSONB)
    crop_base_box: Mapped[list[int] | None] = mapped_column(JSONB)
    rotation: Mapped[int] = mapped_column(server_default="0", default=0)
    split_id: Mapped[str | None]
    split_side: Mapped[str | None]
    split_source_filename: Mapped[str | None]
    split_source_page_label: Mapped[str | None]
    split_source_box: Mapped[list[int] | None] = mapped_column(JSONB)
    split_source_rotation: Mapped[int | None]
    ocr_text: Mapped[str | None] = mapped_column(Text)
    # SQL NULL means OCR has not saved positions. JSON `null` looks the same
    # in Python but is missed by the queue's `IS NULL` check.
    ocr_lines: Mapped[list[dict] | None] = mapped_column(JSONB(none_as_null=True))
    ocr_region: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    ocr_corrected: Mapped[bool] = mapped_column(Boolean, server_default=false(), default=False)
    # An editor's corrected lines with the scan position each one keeps ({text, bbox, outline};
    # bbox is null for a line the editor added). Null until the transcript is corrected.
    ocr_corrected_lines: Mapped[list[dict] | None] = mapped_column(JSONB(none_as_null=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
