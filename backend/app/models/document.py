from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, Index, String, Text, func, text
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class Document(Base):
    """One archival item (e.g. a letter or a ledger), described by its metadata."""

    __tablename__ = "documents"
    __table_args__ = (
        CheckConstraint("year_to >= year_from", name="year_range"),
        # Deleted records stay available for history, but their references can be reused.
        Index("uq_documents_active_reference", "reference", unique=True, postgresql_where=text("deleted_at IS NULL")),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    reference: Mapped[str] = mapped_column()
    authors: Mapped[list[str]] = mapped_column(
        ARRAY(String), default=list, server_default="{}"
    )
    subjects: Mapped[list[str]] = mapped_column(
        ARRAY(String), default=list, server_default="{}"
    )
    year_from: Mapped[int | None] = mapped_column(index=True)
    year_to: Mapped[int | None]
    summary: Mapped[str | None] = mapped_column(Text)
    # Suggested with the summary from the document's text: people, places, ships, goods, topics.
    keywords: Mapped[list[str]] = mapped_column(
        ARRAY(String), default=list, server_default="{}"
    )
    ocr_pdf_key: Mapped[str | None]
    # Optional help for text recognition, set once when the document is created: notes about the
    # document, and an example image of its handwriting (private storage key) with its exact text.
    ocr_notes: Mapped[str | None] = mapped_column(Text)
    ocr_example_key: Mapped[str | None]
    ocr_example_text: Mapped[str | None] = mapped_column(Text)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    updated_by: Mapped[str | None]
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
