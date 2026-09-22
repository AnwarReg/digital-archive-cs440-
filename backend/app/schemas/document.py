from datetime import datetime

from pydantic import BaseModel, ConfigDict, field_validator, model_validator


class DocumentBase(BaseModel):
    """Fields shared by what the API receives and what it returns."""

    reference: str | None = None
    author: str | None = None
    subject: str | None = None
    description: str | None = None
    year_from: int | None = None
    year_to: int | None = None


class DocumentCreate(DocumentBase):
    """What an admin sends to create a document."""

    model_config = ConfigDict(str_strip_whitespace=True)

    @field_validator("reference", "author", "subject", "description")
    @classmethod
    def blank_to_none(cls, value: str | None) -> str | None:
        # After stripping, "   " becomes "": store that as "not given" (NULL), not an empty string.
        return value or None

    @model_validator(mode="after")
    def check_document(self) -> "DocumentCreate":
        if (
            self.year_from is not None
            and self.year_to is not None
            and self.year_to < self.year_from
        ):
            raise ValueError("year_to must be the same as or later than year_from")
        # With no title field, a document needs something to identify it in search results.
        if self.reference is None and self.description is None:
            raise ValueError("a document needs at least a reference or a description")
        return self


class DocumentRead(DocumentBase):
    """What the API returns. Soft-deleted documents are never returned, so there's no deleted_at."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    created_at: datetime
    updated_at: datetime
    updated_by: str | None
