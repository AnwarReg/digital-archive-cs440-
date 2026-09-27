"""Read-only API scaffold. No archive data is served until services and auth exist."""

from typing import Annotated, Literal

from fastapi import APIRouter, Query, Response

from app.schemas.archive import FileResults, FilterOptions, PageDetail, SearchParams, SearchResults
from app.services import archive

router = APIRouter(tags=["archive"], responses={501: {"description": "Not implemented yet"}})
# TODO: require a validated Clerk session and project authorization before serving data.


@router.get("/documents", response_model=FileResults)
def list_documents(
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 6,
):
    return archive.list_documents(page, page_size)


@router.get("/search", response_model=SearchResults)
def search_pages(params: Annotated[SearchParams, Query()]):
    return archive.search_pages(params)


@router.get("/filters", response_model=FilterOptions)
def get_filters():
    return archive.get_filters()


@router.get("/pages/{page_id}", response_model=PageDetail)
def get_page(page_id: str):
    return archive.get_page(page_id)


@router.get("/pages/{page_id}/image", response_class=Response,
            responses={200: {"content": {"image/jpeg": {}, "image/png": {}, "image/webp": {}}}})
def get_image(page_id: str, variant: Literal["full", "thumbnail"] = "full"):
    return archive.get_image(page_id, variant)
