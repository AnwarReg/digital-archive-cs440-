"""Provisional frontend contracts, independent of the future database schema."""

from typing import Literal

from pydantic import BaseModel, Field, model_validator


class SearchParams(BaseModel):
    q: str = ""
    file: str = ""
    author: str = ""
    location: str = ""
    subject: str = ""
    from_: int | None = Field(default=None, alias="from", ge=1, le=9999)
    to: int | None = Field(default=None, ge=1, le=9999)
    sort: Literal["reference", "oldest", "newest", "relevance"] = "reference"
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=6, ge=1, le=100)

    @model_validator(mode="after")
    def validate_range(self):
        if self.from_ is not None and self.to is not None and self.from_ > self.to:
            raise ValueError("The end year must be on or after the start year.")
        return self


class ArchiveFile(BaseModel):
    id: str
    reference: str
    years: str | None = None
    name: str | None = None
    description: str | None = None
    pageCount: int
    thumbnail: str | None = None


class FileResults(BaseModel):
    items: list[ArchiveFile]
    total: int
    page: int
    pageCount: int


class PageSummary(BaseModel):
    id: str
    file: str
    document: str
    reference: str
    position: int
    pageCount: int
    authors: list[str] = Field(default_factory=list)
    subjects: list[str] = Field(default_factory=list)
    location: str | None = None
    year_from: int | None = None
    year_to: int | None = None
    description: str | None = None
    snippet: str | None = None
    thumbnail: str | None = None


class PageDetail(PageSummary):
    text: str | None = None
    transcriptionStatus: Literal["pending", "available", "failed"]
    image: str | None = None
    previousPageId: str | None = None
    nextPageId: str | None = None


class SearchResults(BaseModel):
    items: list[PageSummary]
    total: int
    page: int
    pageCount: int


class FilterOptions(BaseModel):
    file: list[str]
    author: list[str]
    location: list[str]
    subject: list[str]
