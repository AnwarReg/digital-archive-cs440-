"""Homepage pictures editors can replace: the opening picture and the footer picture.

A replaced picture is stored once, scaled down for the web, under site/home/. Places with no
replacement show the site's own picture, so putting the original back just forgets the upload.
"""

from hashlib import sha256
from io import BytesIO
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException, UploadFile

from app.services import media

SLOTS = ("hero", "footer")
# Both pictures fill the width of the page.
MAX_SIDE = 2560


def store(file: UploadFile, slot: str) -> str:
    """Save an uploaded picture and return its storage key."""
    try:
        image = media.decode_photo(BytesIO(file.file.read(media.MAX_UPLOAD_BYTES + 1)), file.content_type)
    except media.MediaError as error:
        raise HTTPException(error.status_code, detail=error.detail) from error
    key = f"site/home/{slot}-{uuid4().hex}.jpg"
    path = media.storage_root() / key
    try:
        image.thumbnail((MAX_SIDE, MAX_SIDE))
        path.parent.mkdir(parents=True, exist_ok=True)
        image.save(path, format="JPEG", quality=media.WEB_QUALITY, optimize=True)
    finally:
        image.close()
    return key


def forget(key: str | None) -> None:
    """Delete a picture that is no longer used."""
    if key:
        (media.storage_root() / key).unlink(missing_ok=True)


def file_path(key: str) -> Path:
    try:
        return media.derivative_path(key)
    except media.MediaError as error:
        raise HTTPException(error.status_code, detail=error.detail) from error


def urls(images: dict[str, str]) -> dict[str, str]:
    """Public addresses of the replaced pictures; the version changes with every new upload."""
    return {slot: f"/api/site/home/images/{slot}?v={sha256(key.encode()).hexdigest()[:12]}"
            for slot, key in images.items() if slot in SLOTS}
