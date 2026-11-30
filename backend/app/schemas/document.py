from datetime import datetime

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, computed_field, field_validator, model_validator


class DocumentBase(BaseModel):
    """Fields shared by what the API receives and what it returns."""

    reference: str
    authors: list[str] = Field(default_factory=list)
    subjects: list[str] = Field(default_factory=list)
    year_from: int | None = None
    year_to: int | None = None


class DocumentCreate(DocumentBase):
    """What an admin sends to create a document."""

    model_config = ConfigDict(str_strip_whitespace=True)

    # Optional notes sent to text recognition with every page of this document (names, places,
    # abbreviations). The archive's general context is always included as well.
    ocr_notes: str | None = Field(default=None, max_length=4000)
    # A handwriting example from the library to read this document's pages with.
    ocr_example_id: int | None = Field(default=None, gt=0)

    @field_validator("ocr_notes")
    @classmethod
    def blank_notes_are_none(cls, value: str | None) -> str | None:
        return value or None

    @field_validator("reference")
    @classmethod
    def reference_not_blank(cls, value: str) -> str:
        if not value or not value.strip():
            raise ValueError("reference cannot be blank")
        return value.strip()

    @field_validator("authors", "subjects")
    @classmethod
    def clean_string_list(cls, values: list[str]) -> list[str]:
        # Strip whitespace from each item and filter out empty strings
        return [v.strip() for v in values if v and v.strip()]

    @model_validator(mode="after")
    def check_document(self) -> "DocumentCreate":
        if (
            self.year_from is not None
            and self.year_to is not None
            and self.year_to < self.year_from
        ):
            raise ValueError("year_to must be the same as or later than year_from")
        return self


class DocumentLocationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str


class DocumentLocationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    location_id: int = Field(gt=0, strict=True)


class DocumentLocationLink(BaseModel):
    document_id: int
    location_id: int


class DocumentRead(DocumentBase):
    """What the API returns."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    summary: str | None = None
    ocr_notes: str | None = None
    ocr_example_id: int | None = None
    keywords: list[str] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime
    locations: list[DocumentLocationRead] = Field(default_factory=list)
    ocr_pdf_key: str | None = Field(default=None, exclude=True)

    @computed_field
    @property
    def has_searchable_pdf(self) -> bool:
        # The latest OCR job can be done while an image edit has invalidated its PDF.
        return bool(self.ocr_pdf_key)

    @computed_field
    @property
    def has_ocr_example(self) -> bool:
        return self.ocr_example_id is not None


class DocumentPatch(BaseModel):
    """Fields that may be changed without replacing the entire document."""

    model_config = ConfigDict(str_strip_whitespace=True)

    reference: str | None = None
    authors: list[str] | None = None
    subjects: list[str] | None = None
    year_from: int | None = None
    year_to: int | None = None

    @field_validator("reference")
    @classmethod
    def reference_not_blank(cls, value: str | None) -> str | None:
        if value is not None and not value.strip():
            raise ValueError("reference cannot be blank")
        return value

    @field_validator("authors", "subjects")
    @classmethod
    def clean_string_list(cls, values: list[str] | None) -> list[str] | None:
        if values is None:
            return values
        return [value.strip() for value in values if value and value.strip()]

    @model_validator(mode="after")
    def reject_null_for_non_nullable_fields(self) -> "DocumentPatch":
        for field in ("reference", "authors", "subjects"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null")
        return self


class DocumentSearchParams(BaseModel):
    q: str | None = None
    authors: list[str] = Field(default_factory=list)
    subjects: list[str] = Field(default_factory=list)
    year_from: int | None = Field(default=None, ge=1, le=9999)
    year_to: int | None = Field(default=None, ge=1, le=9999)
    location_id: int | None = Field(default=None, ge=1)
    sort: Literal["relevance", "reference", "year_from", "year_newest", "created_at"] = "reference"
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=6, ge=1, le=100)

    @model_validator(mode="after")
    def validate_range(self):
        if self.year_from is not None and self.year_to is not None and self.year_from > self.year_to:
            raise ValueError("year_to must be the same as or later than year_from")
        return self


class DocumentMetadataMatch(BaseModel):
    field: Literal["Reference", "Author", "Subject", "Keyword", "Year", "Summary", "Location", "Metadata"]
    value: str


class DocumentCard(BaseModel):
    id: int
    reference: str
    authors: list[str] = Field(default_factory=list)
    subjects: list[str]
    year_from: int | None
    year_to: int | None = None
    locations: list[str] = Field(default_factory=list)
    summary: str | None = None
    keywords: list[str] = Field(default_factory=list)
    page_count: int
    thumbnail_url: str | None
    ocr_status: Literal["pending", "processing", "done", "failed", "cancelled"] | None
    snippet: str | None = None
    match_source: Literal["metadata", "ocr"] | None = None
    metadata_match: DocumentMetadataMatch | None = None


class DocumentSearchResults(BaseModel):
    items: list[DocumentCard]
    total: int
    page: int
    page_size: int
