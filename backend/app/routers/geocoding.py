from typing import Annotated

from fastapi import APIRouter, HTTPException, Query
import httpx2

from app.schemas.geocoding import GeocodeMatch
from app.services import geocoding

router = APIRouter(prefix="/geocoding", tags=["geocoding"])


@router.get("/places", response_model=list[GeocodeMatch], responses={502: {"description": "Geocoding provider unavailable"}})
def search_places(q: Annotated[str, Query(min_length=1, max_length=200)]):
    try:
        return geocoding.search_places(q)
    except httpx2.HTTPError as exc:
        raise HTTPException(status_code=502, detail="The geocoding service is unavailable") from exc
