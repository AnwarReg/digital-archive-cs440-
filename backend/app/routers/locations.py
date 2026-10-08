from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path
from sqlalchemy.orm import Session

from app.db import get_db
from app.schemas.location import LocationCreate, LocationDetail, LocationRead
from app.services import locations

router = APIRouter(prefix="/locations", tags=["locations"])
DbSession = Annotated[Session, Depends(get_db)]


@router.post("", response_model=LocationRead, status_code=201,
             responses={409: {"description": "Location name already exists"}})
def create_location(payload: LocationCreate, db: DbSession):
    return locations.create_location(db, payload)


@router.get("", response_model=list[LocationRead])
def list_locations(db: DbSession, has_coordinates: bool = False):
    return locations.list_locations(db, has_coordinates)


@router.get("/{location_id}", response_model=LocationDetail, responses={
    401: {"description": "Missing or invalid session"},
    403: {"description": "Account not approved"},
    404: {"description": "Location not found"},
})
def get_location(location_id: Annotated[int, Path(gt=0)], db: DbSession):
    location = locations.get_location(db, location_id)
    if location is None:
        raise HTTPException(status_code=404, detail="Location not found")
    return location
