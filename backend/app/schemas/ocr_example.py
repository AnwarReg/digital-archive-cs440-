from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

MAX_EXAMPLE_TEXT = 20_000
MAX_EXAMPLE_NAME = 200


class OcrExampleRead(BaseModel):
    """One handwriting example in the library. Its image is served separately to editors."""

    id: int
    name: str
    text: str
    source_document_id: int | None
    source_image_id: int | None
    # Where it came from and how many documents read with it, for the Examples page.
    source_reference: str | None = None
    document_count: int = 0
    created_at: datetime
    updated_at: datetime


class OcrExampleUpdate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str | None = Field(default=None, min_length=1, max_length=MAX_EXAMPLE_NAME)
    text: str | None = Field(default=None, min_length=1, max_length=MAX_EXAMPLE_TEXT)


class OcrExampleFromPage(BaseModel):
    """Add a page whose transcript an editor has verified, or update its text if it is already in."""

    document_id: int = Field(gt=0)
    image_id: int = Field(gt=0)
    name: str | None = Field(default=None, max_length=MAX_EXAMPLE_NAME)

    @field_validator("name")
    @classmethod
    def blank_name_is_none(cls, value: str | None) -> str | None:
        return value.strip() or None if value else None
