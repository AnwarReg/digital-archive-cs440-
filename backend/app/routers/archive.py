"""Read-only API scaffold. No archive data is served until services and auth exist."""

from typing import Literal

from fastapi import APIRouter, Response

from app.schemas.archive import PageDetail
from app.services import archive

router = APIRouter(tags=["archive"], responses={501: {"description": "Not implemented yet"}})
# TODO: require a validated Clerk session and project authorization before serving data.


@router.get("/pages/{page_id}", response_model=PageDetail)
def get_page(page_id: str):
    return archive.get_page(page_id)


@router.get("/pages/{page_id}/image", response_class=Response,
            responses={200: {"content": {"image/jpeg": {}, "image/png": {}, "image/webp": {}}}})
def get_image(page_id: str, variant: Literal["full", "thumbnail"] = "full"):
    return archive.get_image(page_id, variant)
