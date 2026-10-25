from pathlib import Path

from fastapi import HTTPException, UploadFile, status
from PIL import Image
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.services import media
from app.models import Document, DocumentImage, OcrJob
from app.schemas.document_images import DocumentImageUpdate


def _process_and_save(file: UploadFile, document_id: int, stem: str) -> tuple[str, str, str]:
    """Save original, web JPEG, and thumbnail. Returns (original_key, image_key, thumbnail_key)."""
    storage_root = media.storage_root()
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

    img_path = img_dir / f"{stem}.jpg"
    thumb_path = thumb_dir / f"{stem}.jpg"
    media.save_derivatives(img, img_path, thumb_path)
    img.close()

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

    # Serialize the row insert with OCR job claims/completion. The lock is taken
    # only after image conversion, so parallel page uploads can still prepare files.
    document = db.scalar(
        select(Document)
        .where(Document.id == document_id, Document.deleted_at.is_(None))
        .with_for_update()
    )
    if document is None:
        for key in (original_key, image_key, thumbnail_key):
            try:
                media.derivative_path(key).unlink(missing_ok=True)
            except OSError:
                pass
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")
    document.ocr_pdf_key = None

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
    return media.derivative_path(key), "image/jpeg"


def update_image(
    db: Session,
    document_id: int,
    image_id: int,
    data: DocumentImageUpdate,
) -> DocumentImage:
    document = db.scalar(
        select(Document)
        .where(Document.id == document_id, Document.deleted_at.is_(None))
        .with_for_update()
    )
    if document is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")

    image = db.scalars(
        select(DocumentImage).where(
            DocumentImage.id == image_id,
            DocumentImage.document_id == document_id,
        )
    ).first()
    if image is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Image not found")

    position_changing = (
        "position" in data.model_fields_set
        and data.position is not None
        and data.position != image.position
    )
    if position_changing:
        job_rows = db.scalars(
            select(OcrJob)
            .where(
                OcrJob.document_id == document_id,
                OcrJob.status.in_(["pending", "processing"]),
            )
            .with_for_update()
        ).all()
        if any(j.status == "processing" for j in job_rows):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An OCR job is active for this document. Try again after it finishes.",
            )
        document.ocr_pdf_key = None
        image.position = data.position
    if "page_label" in data.model_fields_set:
        image.page_label = data.page_label

    try:
        db.commit()
    except IntegrityError as e:
        db.rollback()
        detail = str(e.orig)
        if "uq_document_images_document_position" in detail:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Position {data.position} is already taken for this document")
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Conflict updating image")
    db.refresh(image)
    return image


def delete_image(db: Session, document_id: int, image_id: int) -> None:
    document = db.scalar(
        select(Document)
        .where(Document.id == document_id, Document.deleted_at.is_(None))
        .with_for_update()
    )
    if document is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")

    image = db.scalars(
        select(DocumentImage).where(
            DocumentImage.id == image_id,
            DocumentImage.document_id == document_id,
        )
    ).first()
    if image is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Image not found")

    job_rows = db.scalars(
        select(OcrJob)
        .where(
            OcrJob.document_id == document_id,
            OcrJob.status.in_(["pending", "processing"]),
        )
        .with_for_update()
    ).all()
    if any(j.status == "processing" for j in job_rows):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An OCR job is active for this document. Try again after it finishes.",
        )

    keys = (image.original_key, image.image_key, image.thumbnail_key)
    db.delete(image)
    document.ocr_pdf_key = None
    for job in job_rows:
        job.status = "cancelled"
        job.error = "Page deleted before OCR completed."
        job.finished_at = func.now()
    db.commit()

    storage_root = media.storage_root()
    for key in keys:
        path = (storage_root / key).resolve()
        if path.is_relative_to(storage_root):
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass  # row is already gone; orphaned files can be reconciled separately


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
