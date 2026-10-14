"""Provisional frontend contracts, independent of the future database schema."""

from typing import Literal

from pydantic import BaseModel, Field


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
