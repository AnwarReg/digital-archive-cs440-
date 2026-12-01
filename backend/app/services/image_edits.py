"""Reversible document page crops and splits."""

from io import BytesIO
from uuid import uuid4

from fastapi import HTTPException
from PIL import Image
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Document, DocumentImage, OcrJob
from app.schemas.document_images import ImageCrop, ImageRotation, ImageSplit
from app.services import media, ocr_jobs
from app.services.document_images import _decode_nef, _remove_upload_files, _renumber


def _locked_page(db: Session, document_id: int, image_id: int) -> tuple[Document, DocumentImage]:
    # Serialize page edits with reorder, delete, and OCR publication for this document.
    document = db.scalar(select(Document).where(
        Document.id == document_id, Document.deleted_at.is_(None)
    ).with_for_update())
    if document is None:
        raise HTTPException(404, "Archive not found")
    image = db.scalar(select(DocumentImage).where(
        DocumentImage.id == image_id, DocumentImage.document_id == document_id
    ))
    if image is None:
        raise HTTPException(404, "Image not found")
    active = db.scalars(select(OcrJob).where(
        OcrJob.document_id == document_id, OcrJob.status.in_(ocr_jobs.ACTIVE_STATUSES)
    ).with_for_update()).all()
    if any(job.status == "processing" for job in active):
        raise HTTPException(409, "OCR is processing this archive. Try again after it finishes.")
    return document, image


def _source(image: DocumentImage, rotation: int | None = None) -> Image.Image:
    # Rebuild from the retained upload in the orientation used by page coordinates.
    path = media.derivative_path(image.original_key)
    raw = path.read_bytes()
    if path.suffix.lower() == ".nef":
        source = _decode_nef(raw)
    else:
        content_type = "image/png" if path.suffix.lower() == ".png" else "image/jpeg"
        source = media.decode_photo(BytesIO(raw), content_type)
    turns = (image.rotation if rotation is None else rotation) % 360
    if turns:
        if turns in (90, 180, 270):
            rotated = source.transpose({90: Image.Transpose.ROTATE_270, 180: Image.Transpose.ROTATE_180,
                                        270: Image.Transpose.ROTATE_90}[turns])
        else:
            rotated = source.rotate(-turns, resample=Image.Resampling.BICUBIC,
                                    expand=True, fillcolor=(255, 255, 255))
        source.close()
        return rotated
    return source


def _turn_box(box: list[int] | None, width: int, height: int, degrees: int) -> list[int] | None:
    # Keep crop coordinates attached to the same pixels after the source turns.
    if box is None:
        return None
    left, top, right, bottom = box
    if degrees == 90:
        return [height - bottom, left, height - top, right]
    if degrees == -90:
        return [top, width - right, bottom, width - left]
    return [width - right, height - bottom, width - left, height - top]


def _bounds(image: DocumentImage, source: Image.Image) -> list[int]:
    return list(image.crop_box or [0, 0, source.width, source.height])


def _save_derivatives(source: Image.Image, box: list[int], document_id: int) -> tuple[str, str]:
    # Unique paths keep failed edits from replacing any image currently in use.
    root = media.storage_root()
    stem = uuid4().hex
    full = root / "documents" / str(document_id) / "images" / f"edit-{stem}.jpg"
    thumb = root / "documents" / str(document_id) / "thumbnails" / f"edit-{stem}.jpg"
    full.parent.mkdir(parents=True, exist_ok=True)
    thumb.parent.mkdir(parents=True, exist_ok=True)
    keys = (full.relative_to(root).as_posix(), thumb.relative_to(root).as_posix())
    try:
        with source.crop(tuple(box)) as cut:
            media.save_derivatives(cut, full, thumb)
    except Exception:
        _remove_upload_files(document_id, keys)
        raise
    return keys


def _invalidate_recognition(db: Session, document: Document) -> str | None:
    # Editors prepare all page images first; OCR starts only when they request it.
    old_pdf_key = document.ocr_pdf_key
    document.ocr_pdf_key = None
    document.summary = None
    document.keywords = []
    for job in db.scalars(select(OcrJob).where(
        OcrJob.document_id == document.id, OcrJob.status == "pending"
    ).with_for_update()).all():
        job.status = "cancelled"
        job.error = "Page image changed before OCR started."
        job.finished_at = func.now()
    return old_pdf_key


def _finish(document_id: int, old_pdf_key: str | None, old_keys: tuple[str, ...]) -> None:
    # Remove superseded derivatives only after the database points elsewhere.
    media.remove_searchable_pdf(old_pdf_key, document_id)
    _remove_upload_files(document_id, old_keys)


def crop_image(db: Session, document_id: int, image_id: int, data: ImageCrop) -> DocumentImage:
    staged: tuple[str, ...] = ()
    try:
        document, image = _locked_page(db, document_id, image_id)
        with _source(image) as source:
            left, top, right, bottom = _bounds(image, source)
            width, height = right - left, bottom - top
            box = [left + round(width * data.left), top + round(height * data.top),
                   left + round(width * data.right), top + round(height * data.bottom)]
            if box[2] - box[0] < 2 or box[3] - box[1] < 2:
                raise HTTPException(422, "Crop must be at least two pixels wide and high")
            if box == _bounds(image, source):
                raise HTTPException(422, "Crop does not change the image")
            staged = _save_derivatives(source, box, document_id)
        old_keys = (image.image_key, image.thumbnail_key)
        if image.crop_box == image.crop_base_box:
            image.crop_base_box = image.crop_box
        image.crop_box = box
        image.image_key, image.thumbnail_key = staged
        image.ocr_text = image.ocr_lines = None
        # OCR selections and corrections refer to the old image pixels.
        image.ocr_region = None
        image.ocr_corrected = False
        image.ocr_corrected_lines = None
        old_pdf_key = _invalidate_recognition(db, document)
        db.commit()
    except Exception:
        db.rollback()
        _remove_upload_files(document_id, staged)
        raise
    _finish(document_id, old_pdf_key, old_keys)
    db.refresh(image)
    return image


def undo_crop(db: Session, document_id: int, image_id: int) -> DocumentImage:
    staged: tuple[str, ...] = ()
    try:
        document, image = _locked_page(db, document_id, image_id)
        if image.crop_box == image.crop_base_box:
            raise HTTPException(409, "This image has no crop to undo")
        with _source(image) as source:
            box = image.crop_base_box or [0, 0, source.width, source.height]
            staged = _save_derivatives(source, box, document_id)
        old_keys = (image.image_key, image.thumbnail_key)
        image.image_key, image.thumbnail_key = staged
        image.crop_box = image.crop_base_box
        image.ocr_text = image.ocr_lines = None
        image.ocr_region = None
        image.ocr_corrected = False
        image.ocr_corrected_lines = None
        old_pdf_key = _invalidate_recognition(db, document)
        db.commit()
    except Exception:
        db.rollback()
        _remove_upload_files(document_id, staged)
        raise
    _finish(document_id, old_pdf_key, old_keys)
    db.refresh(image)
    return image


def rotate_image(db: Session, document_id: int, image_id: int, data: ImageRotation) -> DocumentImage:
    staged: tuple[str, ...] = ()
    try:
        document, image = _locked_page(db, document_id, image_id)
        if data.degrees % 90 and (image.crop_box is not None or image.split_id):
            raise HTTPException(409, "Undo the crop or split before straightening this image")
        with _source(image) as source:
            width, height = source.size
            box = _turn_box(image.crop_box, width, height, data.degrees)
            base_box = _turn_box(image.crop_base_box, width, height, data.degrees)
        next_rotation = (image.rotation + data.degrees) % 360
        with _source(image, next_rotation) as turned:
            staged = _save_derivatives(turned, box or [0, 0, turned.width, turned.height], document_id)
        old_keys = (image.image_key, image.thumbnail_key)
        image.rotation = next_rotation
        image.crop_box = box
        image.crop_base_box = base_box
        image.image_key, image.thumbnail_key = staged
        image.ocr_text = image.ocr_lines = image.ocr_region = None
        image.ocr_corrected = False
        image.ocr_corrected_lines = None
        old_pdf_key = _invalidate_recognition(db, document)
        db.commit()
    except Exception:
        db.rollback()
        _remove_upload_files(document_id, staged)
        raise
    _finish(document_id, old_pdf_key, old_keys)
    db.refresh(image)
    return image


def split_image(db: Session, document_id: int, image_id: int, data: ImageSplit) -> list[DocumentImage]:
    staged: tuple[str, ...] = ()
    try:
        document, image = _locked_page(db, document_id, image_id)
        if image.split_id:
            raise HTTPException(409, "Undo this split before splitting a half again")
        with _source(image) as source:
            left, top, right, bottom = _bounds(image, source)
            middle = left + round((right - left) * data.fraction)
            if middle - left < 2 or right - middle < 2:
                raise HTTPException(422, "Each half must be at least two pixels wide")
            boxes = ([left, top, middle, bottom], [middle, top, right, bottom])
            staged = _save_derivatives(source, boxes[0], document_id)
            staged += _save_derivatives(source, boxes[1], document_id)
        old_keys = (image.image_key, image.thumbnail_key)
        pages = list(db.scalars(select(DocumentImage).where(
            DocumentImage.document_id == document_id
        ).order_by(DocumentImage.position, DocumentImage.id)).all())
        index = pages.index(image)
        group = uuid4().hex
        children = []
        for side, box, keys in zip(("left", "right"), boxes, (staged[:2], staged[2:])):
            children.append(DocumentImage(
                document_id=document_id, filename=f"{image.filename}-{side}-{group[:8]}",
                position=min(page.position for page in pages) - len(pages) - len(children) - 1,
                page_label=image.page_label, original_key=image.original_key,
                image_key=keys[0], thumbnail_key=keys[1], crop_box=box,
                crop_base_box=box, rotation=image.rotation, split_id=group, split_side=side,
                split_source_filename=image.filename,
                split_source_page_label=image.page_label,
                split_source_box=image.crop_box,
                split_source_rotation=image.rotation,
            ))
        db.delete(image)
        db.flush()
        db.add_all(children)
        db.flush()
        _renumber(db, pages[:index] + children + pages[index + 1:])
        old_pdf_key = _invalidate_recognition(db, document)
        db.commit()
    except Exception:
        db.rollback()
        _remove_upload_files(document_id, staged)
        raise
    _finish(document_id, old_pdf_key, old_keys)
    for child in children:
        db.refresh(child)
    return children


def undo_split(db: Session, document_id: int, image_id: int) -> DocumentImage:
    staged: tuple[str, ...] = ()
    try:
        document, image = _locked_page(db, document_id, image_id)
        if not image.split_id:
            raise HTTPException(409, "This image is not part of a split")
        siblings = list(db.scalars(select(DocumentImage).where(
            DocumentImage.document_id == document_id,
            DocumentImage.split_id == image.split_id
        )).all())
        if len(siblings) != 2 or {page.split_side for page in siblings} != {"left", "right"}:
            raise HTTPException(409, "Both split images must exist to undo the split")
        source_rotation = image.split_source_rotation or 0
        with _source(image, source_rotation) as source:
            box = image.split_source_box or [0, 0, source.width, source.height]
            staged = _save_derivatives(source, box, document_id)
        old_keys = tuple(key for page in siblings for key in (page.image_key, page.thumbnail_key))
        pages = list(db.scalars(select(DocumentImage).where(
            DocumentImage.document_id == document_id
        ).order_by(DocumentImage.position, DocumentImage.id)).all())
        index = min(pages.index(page) for page in siblings)
        restored = DocumentImage(
            document_id=document_id, filename=image.split_source_filename,
            position=min(page.position for page in pages) - len(pages) - 1,
            page_label=image.split_source_page_label, original_key=image.original_key,
            image_key=staged[0], thumbnail_key=staged[1], crop_box=image.split_source_box,
            rotation=source_rotation,
        )
        for page in siblings:
            db.delete(page)
        db.flush()
        db.add(restored)
        db.flush()
        ordered = [page for page in pages if page not in siblings]
        ordered.insert(index, restored)
        _renumber(db, ordered)
        old_pdf_key = _invalidate_recognition(db, document)
        db.commit()
    except Exception:
        db.rollback()
        _remove_upload_files(document_id, staged)
        raise
    _finish(document_id, old_pdf_key, old_keys)
    db.refresh(restored)
    return restored
