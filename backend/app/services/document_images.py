from pathlib import Path

from fastapi import HTTPException, UploadFile, status
from PIL import Image
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import settings
from app.models import Document, DocumentImage

THUMBNAIL_SIZE = (300, 300)
WEB_QUALITY = 85


def _process_and_save(file: UploadFile, document_id: int, stem: str) -> tuple[str, str, str]:
    """Save original, web JPEG, and thumbnail. Returns (original_key, image_key, thumbnail_key)."""
    storage_root = Path(settings.storage_path)
    base = storage_root / "documents" / str(document_id)

    orig_dir = base / "originals"
    img_dir = base / "images"
    thumb_dir = base / "thumbnails"
    for d in (orig_dir, img_dir, thumb_dir):
        d.mkdir(parents=True, exist_ok=True)

    raw = file.file.read()
    suffix = Path(file.filename or "upload").suffix or ".jpg"

    # Save original as-is
    orig_path = orig_dir / f"{stem}{suffix}"
    orig_path.write_bytes(raw)

    # Open with Pillow for derivatives
    from io import BytesIO
    img = Image.open(BytesIO(raw)).convert("RGB")

    # Web-quality JPEG
    img_path = img_dir / f"{stem}.jpg"
    img.save(img_path, format="JPEG", quality=WEB_QUALITY, optimize=True)

    # Thumbnail (fits within THUMBNAIL_SIZE, preserves aspect ratio)
    thumb = img.copy()
    thumb.thumbnail(THUMBNAIL_SIZE)
    thumb_path = thumb_dir / f"{stem}.jpg"
    thumb.save(thumb_path, format="JPEG", quality=WEB_QUALITY, optimize=True)

    def rel(p: Path) -> str:
        return str(p.relative_to(storage_root))

    return rel(orig_path), rel(img_path), rel(thumb_path)


def upload_image(
    db: Session,
    document_id: int,
    file: UploadFile,
    position: int,
    page_label: str | None,
) -> DocumentImage:
    document = db.get(Document, document_id)
    if document is None or document.deleted_at is not None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")

    stem = Path(file.filename or "upload").stem

    original_key, image_key, thumbnail_key = _process_and_save(file, document_id, stem)

    image = DocumentImage(
        document_id=document_id,
        filename=stem,
        position=position,
        page_label=page_label,
        original_key=original_key,
        image_key=image_key,
        thumbnail_key=thumbnail_key,
    )
    db.add(image)
    try:
        db.commit()
    except IntegrityError as e:
        db.rollback()
        detail = str(e.orig)
        if "uq_document_images_document_position" in detail:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Position {position} is already taken for this document")
        if "uq_document_images_document_filename" in detail:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"A page with filename '{stem}' already exists for this document")
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Conflict inserting image")
    db.refresh(image)
    return image


def get_image_file(db: Session, document_id: int, image_id: int, variant: str) -> tuple[Path, str]:
    document = db.get(Document, document_id)
    if document is None or document.deleted_at is not None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")

    image = db.scalars(
        select(DocumentImage).where(
            DocumentImage.id == image_id,
            DocumentImage.document_id == document_id,
        )
    ).first()
    if image is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Image not found")

    key = image.thumbnail_key if variant == "thumbnail" else image.image_key
    storage_root = Path(settings.storage_path).resolve()
    path = (storage_root / key).resolve()

    if not path.is_relative_to(storage_root):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Image not found")

    if not path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Image file not found")

    return path, "image/jpeg"


def list_images(db: Session, document_id: int) -> list[DocumentImage]:
    document = db.get(Document, document_id)
    if document is None or document.deleted_at is not None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")

    return list(
        db.scalars(
            select(DocumentImage)
            .where(DocumentImage.document_id == document_id)
            .order_by(DocumentImage.position)
        ).all()
    )
