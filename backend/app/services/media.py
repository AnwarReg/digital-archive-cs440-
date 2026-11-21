"""Private filesystem helpers shared by document and location media."""
from io import BytesIO
from pathlib import Path, PurePosixPath
from typing import BinaryIO
import logging
import shutil
import warnings

from PIL import Image, ImageOps, UnidentifiedImageError

from app.config import settings

MAX_UPLOAD_BYTES = 20 * 1024 * 1024
MAX_PIXELS = 40_000_000
MAX_DIMENSION = 12_000
THUMBNAIL_SIZE = (300, 300)
WEB_QUALITY = 85


class MediaError(Exception):
    def __init__(self, status_code: int, detail: str):
        self.status_code = status_code
        self.detail = detail
        super().__init__(detail)


def storage_root() -> Path:
    if not settings.storage_path:
        raise MediaError(503, "Media storage is not configured")
    return Path(settings.storage_path).resolve()


def derivative_path(key: str) -> Path:
    root = storage_root()
    path = (root / key).resolve()
    if Path(key).is_absolute() or not path.is_relative_to(root) or not path.is_file():
        raise MediaError(404, "Image file not found")
    return path


def remove_searchable_pdf(key: str | None, document_id: int) -> None:
    # A database key is untrusted for deletion; only this document's OCR PDF may be removed.
    if not key or "\\" in key:
        return
    relative = PurePosixPath(key)
    if (relative.is_absolute() or len(relative.parts) != 3 or
            relative.parts[:2] != ("ocr", str(document_id)) or relative.suffix.lower() != ".pdf"):
        return
    try:
        root = storage_root()
    except MediaError:
        logging.getLogger(__name__).warning("Could not clean up OCR PDF: media storage is unavailable")
        return  # A missing mount must not turn a committed database change into an API failure.
    path = (root / Path(*relative.parts)).resolve()
    if path.is_relative_to(root / "ocr" / str(document_id)):
        try:
            path.unlink(missing_ok=True)
        except OSError:
            # The database is committed, so report an orphan for later cleanup.
            logging.getLogger(__name__).warning("Could not remove superseded OCR PDF %s", path, exc_info=True)


def remove_document_media(document_id: int) -> None:
    root = storage_root()
    if not root.is_dir():
        raise MediaError(503, "Media storage is unavailable")
    for category in ("documents", "ocr"):
        parent = root / category
        folder = parent / str(document_id)
        if not folder.exists() and not folder.is_symlink():
            continue
        if parent.is_symlink() or folder.is_symlink() or folder.resolve().parent != parent.resolve():
            raise MediaError(500, "Document media path is unsafe")
        shutil.rmtree(folder)


def remove_location_media(location_id: int) -> None:
    root = storage_root()
    if not root.is_dir():
        raise MediaError(503, "Media storage is unavailable")
    parent = root / "locations"
    folder = parent / str(location_id)
    if not folder.exists() and not folder.is_symlink():
        return
    if parent.is_symlink() or folder.is_symlink() or folder.resolve().parent != parent.resolve():
        raise MediaError(500, "Location media path is unsafe")
    shutil.rmtree(folder)


def decode_photo(stream: BinaryIO, content_type: str | None) -> Image.Image:
    raw = stream.read(MAX_UPLOAD_BYTES + 1)
    if len(raw) > MAX_UPLOAD_BYTES:
        raise MediaError(413, "Image exceeds the 20 MiB upload limit")
    # Many cameras save JPEGs as MPO (a JPEG with embedded previews); Pillow names it
    # separately, but it is still a JPEG and is re-saved as plain JPEG below.
    expected = {"image/jpeg": {"JPEG", "MPO"}, "image/png": {"PNG"}}.get(content_type)
    if expected is None:
        raise MediaError(415, "Only JPEG and PNG photographs are supported")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(BytesIO(raw)) as source:
                if source.format not in expected:
                    raise MediaError(415, "Image content does not match its MIME type")
                if source.width * source.height > MAX_PIXELS or max(source.size) > MAX_DIMENSION:
                    raise MediaError(413, "Image exceeds 40 million pixels or 12000 pixels per side")
                source.verify()
            with Image.open(BytesIO(raw)) as source:
                source.load()
                return ImageOps.exif_transpose(source).convert("RGB")
    except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise MediaError(413, "Image exceeds the pixel limit") from exc
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as exc:
        raise MediaError(422, "Corrupt image data") from exc


def save_derivatives(image: Image.Image, full: Path, thumbnail: Path) -> None:
    image.save(full, format="JPEG", quality=WEB_QUALITY, optimize=True)
    with image.copy() as thumb:
        thumb.thumbnail(THUMBNAIL_SIZE)
        thumb.save(thumbnail, format="JPEG", quality=WEB_QUALITY, optimize=True)
