# Import every model module here, or Alembic won't see it.
from app.models.document import (
    Document,
    DocumentImage,
    DocumentLocation,
    Location,
    LocationImage,
    OcrJob,
)

__all__ = [
    "Document",
    "DocumentImage",
    "DocumentLocation",
    "Location",
    "LocationImage",
    "OcrJob",
]
