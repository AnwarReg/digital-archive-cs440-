"""The library of handwriting examples used to help text recognition.

An example is a page of handwriting (an image) with its exact text. The OCR worker shows Gemini a
document's chosen example before each of its pages, so it learns that writer's hand. Examples come
from two places: a new upload when a document is created, or a page whose transcript an editor
marked as verified. The image is saved as a copy, so later edits to that page do not change it.
"""

from io import BytesIO
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException, UploadFile, status
from PIL import Image
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Document, DocumentImage, OcrExample
from app.schemas.ocr_example import MAX_EXAMPLE_NAME, MAX_EXAMPLE_TEXT, OcrExampleFromPage, OcrExampleUpdate
from app.services import media
from app.services.document_images import IMAGE_PREPARATION_SLOTS, MAX_NEF_BYTES, _decode_nef

# The example is sent with every page that uses it, so keep it at a sensible size.
MAX_EXAMPLE_SIDE = 2400


def _read(db: Session, example: OcrExample) -> dict:
    reference = db.scalar(select(Document.reference).where(Document.id == example.source_document_id)) \
        if example.source_document_id else None
    used = db.scalar(select(func.count()).select_from(Document).where(
        Document.ocr_example_id == example.id, Document.deleted_at.is_(None)))
    return {
        "id": example.id, "name": example.name, "text": example.text,
        "source_document_id": example.source_document_id, "source_image_id": example.source_image_id,
        "source_reference": reference, "document_count": used or 0,
        "created_at": example.created_at, "updated_at": example.updated_at,
    }


def _clean_text(text: str) -> str:
    text = (text or "").strip()
    if not text:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, detail="The example needs its exact transcription.")
    if len(text) > MAX_EXAMPLE_TEXT:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, detail=f"The transcription is longer than {MAX_EXAMPLE_TEXT} characters.")
    return text


def _save_image(image: Image.Image) -> str:
    key = f"ocr-examples/{uuid4().hex}.jpg"
    path = media.storage_root() / key
    try:
        image.thumbnail((MAX_EXAMPLE_SIDE, MAX_EXAMPLE_SIDE))
        path.parent.mkdir(parents=True, exist_ok=True)
        image.convert("RGB").save(path, format="JPEG", quality=media.WEB_QUALITY, optimize=True)
    finally:
        image.close()
    return key


def _remove_image(key: str | None) -> None:
    if key:
        (media.storage_root() / key).unlink(missing_ok=True)


def _commit(db: Session, example: OcrExample, staged: str | None = None) -> dict:
    try:
        db.commit()
    except Exception:
        db.rollback()
        _remove_image(staged)
        raise
    db.refresh(example)
    return _read(db, example)


def _get(db: Session, example_id: int) -> OcrExample:
    example = db.get(OcrExample, example_id)
    if example is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Example not found")
    return example


def list_examples(db: Session, source_image_id: int | None = None) -> list[dict]:
    query = select(OcrExample).order_by(func.lower(OcrExample.name), OcrExample.id)
    if source_image_id is not None:
        query = query.where(OcrExample.source_image_id == source_image_id)
    return [_read(db, example) for example in db.scalars(query).all()]


def image_path(db: Session, example_id: int) -> Path:
    return media.derivative_path(_get(db, example_id).image_key)


def create_from_upload(db: Session, file: UploadFile, text: str, name: str, user: str) -> dict:
    text = _clean_text(text)
    name = (name or "").strip()[:MAX_EXAMPLE_NAME] or Path(file.filename or "Example").stem
    suffix = Path(file.filename or "example").suffix.lower()
    if suffix not in (".jpg", ".jpeg", ".png", ".nef"):
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail="Use a JPEG, PNG, or NEF image for the example.")
    with IMAGE_PREPARATION_SLOTS:
        try:
            if suffix == ".nef":
                raw = file.file.read(MAX_NEF_BYTES + 1)
                if len(raw) > MAX_NEF_BYTES:
                    raise media.MediaError(413, "NEF image exceeds the 64 MiB upload limit")
                image = _decode_nef(raw)
            else:
                image = media.decode_photo(BytesIO(file.file.read(media.MAX_UPLOAD_BYTES + 1)), file.content_type)
        except media.MediaError as error:
            raise HTTPException(error.status_code, detail=error.detail) from error
        key = _save_image(image)
    example = OcrExample(name=name, text=text, image_key=key, created_by=user, updated_by=user)
    db.add(example)
    return _commit(db, example, staged=key)


def from_page(db: Session, data: OcrExampleFromPage, user: str) -> dict:
    """Add a verified page to the library with its saved transcript, or update its text."""
    page = db.scalar(select(DocumentImage).join(Document).where(
        DocumentImage.id == data.image_id, DocumentImage.document_id == data.document_id,
        Document.deleted_at.is_(None)))
    if page is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Image not found")
    text = _clean_text(page.ocr_text or "")
    example = db.scalar(select(OcrExample).where(OcrExample.source_image_id == page.id))
    if example is not None:
        example.text = text
        if data.name:
            example.name = data.name
        example.updated_by = user
        return _commit(db, example)
    with Image.open(media.derivative_path(page.image_key)) as source:
        key = _save_image(source.copy())
    reference = db.scalar(select(Document.reference).where(Document.id == page.document_id))
    name = data.name or f"{reference} · {page.page_label or page.filename}"
    example = OcrExample(name=name[:MAX_EXAMPLE_NAME], text=text, image_key=key, source_document_id=page.document_id,
                         source_image_id=page.id, created_by=user, updated_by=user)
    db.add(example)
    return _commit(db, example, staged=key)


def update(db: Session, example_id: int, data: OcrExampleUpdate, user: str) -> dict:
    example = _get(db, example_id)
    if data.name is not None:
        example.name = data.name
    if data.text is not None:
        example.text = _clean_text(data.text)
    example.updated_by = user
    return _commit(db, example)


def delete(db: Session, example_id: int) -> None:
    """Remove an example. Documents that used it go back to the shared example pages."""
    example = _get(db, example_id)
    key = example.image_key
    db.delete(example)
    db.commit()
    _remove_image(key)
