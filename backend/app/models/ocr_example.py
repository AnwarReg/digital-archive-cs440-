from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Index, Text, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class OcrExample(Base):
    """A page of handwriting with its exact text, shown to the OCR model before reading pages in
    the same hand. Shared across documents; the image is a saved copy, so later edits to the page
    it came from do not change it."""

    __tablename__ = "ocr_examples"
    __table_args__ = (
        Index("uq_ocr_examples_source_image", "source_image_id", unique=True,
              postgresql_where=text("source_image_id IS NOT NULL")),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str]
    text: Mapped[str] = mapped_column(Text)
    image_key: Mapped[str]
    source_document_id: Mapped[int | None] = mapped_column(ForeignKey("documents.id", ondelete="SET NULL"))
    source_image_id: Mapped[int | None] = mapped_column(ForeignKey("document_images.id", ondelete="SET NULL"))
    created_by: Mapped[str | None]
    updated_by: Mapped[str | None]
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
