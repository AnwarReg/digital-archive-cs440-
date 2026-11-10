from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, computed_field, field_validator


class DocumentImageUpdate(BaseModel):
    position: int | None = None
    page_label: str | None = None


class TranscriptUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Empty text is a valid correction for a blank page; null is not.
    ocr_text: str = Field(max_length=200_000)
    expected_text: str | None = Field(max_length=200_000)


class DocumentImageOrder(BaseModel):
    """The document's complete new page order, first page first."""

    model_config = ConfigDict(extra="forbid")

    image_ids: list[int] = Field(min_length=1)

    @field_validator("image_ids")
    @classmethod
    def no_duplicates(cls, ids: list[int]) -> list[int]:
        if len(set(ids)) != len(ids):
            raise ValueError("each page may appear only once")
        return ids


class DocumentImageRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    document_id: int
    filename: str
    position: int
    page_label: str | None
    ocr_text: str | None
    ocr_corrected: bool
    created_at: datetime

    @computed_field
    @property
    def thumbnail_url(self) -> str:
        return f"/api/documents/{self.document_id}/images/{self.id}/file?variant=thumbnail"
