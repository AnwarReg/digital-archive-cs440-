"""Archive API router connecting endpoints to database services."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from app.db import get_db
from app.schemas.archive import FileResults, FilterOptions, PageDetail, SearchParams, SearchResults
from app.services import archive

router = APIRouter(tags=["archive"])

DbSession = Annotated[Session, Depends(get_db)]


@router.get("/documents", response_model=FileResults)
def list_documents(
    db: DbSession,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 6,
):
    return archive.list_documents(db, page, page_size)


@router.get("/search", response_model=SearchResults)
def search_pages(params: Annotated[SearchParams, Query()], db: DbSession):
    return archive.search_pages(db, params)


@router.get("/filters", response_model=FilterOptions)
def get_filters(db: DbSession):
    return archive.get_filters(db)


@router.get("/pages/{page_id}", response_model=PageDetail)
def get_page(page_id: str, db: DbSession):
    return archive.get_page(db, page_id)


@router.get("/pages/{page_id}/image", response_class=Response,
            responses={200: {"content": {"image/jpeg": {}, "image/png": {}, "image/webp": {}}}})
def get_image(page_id: str, variant: Literal["full", "thumbnail"] = "full"):
    return archive.get_image(page_id, variant)
