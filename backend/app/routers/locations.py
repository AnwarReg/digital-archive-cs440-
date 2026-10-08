from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.db import get_db
from app.schemas.location import LocationCreate, LocationRead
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
