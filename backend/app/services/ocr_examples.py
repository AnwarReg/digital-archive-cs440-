"""An optional example of a document's handwriting, used to help text recognition.

The editor adds it once, when creating the document: an image of part of a page (half a page to
one page works well) and its exact transcription. The OCR worker shows Gemini this example before
each page of the same document, so it learns that writer's hand. It cannot be replaced later.
"""

from io import BytesIO
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException, UploadFile, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Document
from app.services import media
from app.services.document_images import IMAGE_PREPARATION_SLOTS, MAX_NEF_BYTES, _decode_nef

MAX_EXAMPLE_TEXT = 20_000
# The example is sent with every page of the document, so keep it at a sensible size.
MAX_EXAMPLE_SIDE = 2400


def add_example(db: Session, document_id: int, file: UploadFile, text: str, updated_by: str) -> Document:
    text = text.strip()
    if not text:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, detail="The example needs its exact transcription.")
    if len(text) > MAX_EXAMPLE_TEXT:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, detail=f"The transcription is longer than {MAX_EXAMPLE_TEXT} characters.")
    document = db.scalar(select(Document).where(Document.id == document_id, Document.deleted_at.is_(None)))
    if document is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Document not found")
    if document.ocr_example_key:
        raise HTTPException(status.HTTP_409_CONFLICT, detail="This document already has an OCR example.")

    suffix = Path(file.filename or "example").suffix.lower()
    if suffix not in (".jpg", ".jpeg", ".png", ".nef"):
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail="Use a JPEG, PNG, or NEF image for the example.")
    root = media.storage_root()
    key = f"documents/{document_id}/ocr-example/{uuid4().hex}.jpg"
    path = root / key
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
        try:
            image.thumbnail((MAX_EXAMPLE_SIDE, MAX_EXAMPLE_SIDE))
            path.parent.mkdir(parents=True, exist_ok=True)
            image.save(path, format="JPEG", quality=media.WEB_QUALITY, optimize=True)
        finally:
            image.close()

    # Lock the row so two requests cannot both attach an example.
    document = db.scalar(select(Document).where(Document.id == document_id).with_for_update())
    if document is None or document.deleted_at is not None or document.ocr_example_key:
        db.rollback()
        path.unlink(missing_ok=True)
        if document is None or document.deleted_at is not None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Document not found")
        raise HTTPException(status.HTTP_409_CONFLICT, detail="This document already has an OCR example.")
    document.ocr_example_key = key
    document.ocr_example_text = text
    document.updated_by = updated_by
    try:
        db.commit()
    except Exception:
        db.rollback()
        path.unlink(missing_ok=True)
        raise
    db.refresh(document)
    return document
