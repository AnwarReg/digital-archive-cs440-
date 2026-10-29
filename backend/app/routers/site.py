from fastapi import APIRouter
from app.config import settings

router = APIRouter(prefix="/site", tags=["site"])


@router.get("")
def get_site():
    return {"public_read": settings.public_read_access}
