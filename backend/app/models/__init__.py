# Import every model module here, or Alembic won't see it.
from app.models.document import Document
from app.models.document_image import DocumentImage
from app.models.document_location import DocumentLocation
from app.models.location import Location
from app.models.location_image import LocationImage
from app.models.ocr_example import OcrExample
from app.models.ocr_job import OcrJob
from app.models.site_config import SiteConfig

__all__ = [
    "Document",
    "DocumentImage",
    "DocumentLocation",
    "Location",
    "LocationImage",
    "OcrExample",
    "OcrJob",
    "SiteConfig",
]
