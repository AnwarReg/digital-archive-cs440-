import logging
from io import BytesIO
from pathlib import Path
from threading import BoundedSemaphore
from uuid import uuid4

from fastapi import HTTPException, UploadFile, status
from PIL import Image
import rawpy
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.services import media, ocr_jobs, transcript_lines
from app.models import Document, DocumentImage, OcrJob
from app.schemas.document_images import DocumentImageOrder, DocumentImageUpdate, OcrRegion, TranscriptUpdate

MAX_NEF_BYTES = 64 * 1024 * 1024
IMAGE_PREPARATION_SLOTS = BoundedSemaphore(2)
LOG = logging.getLogger(__name__)


def _decode_nef(raw: bytes) -> Image.Image:
    # Decode the RAW sensor data, not the tiny JPEG preview embedded in a NEF.
    if raw[:4] not in (b"II*\x00", b"MM\x00*"):
        raise media.MediaError(422, "Invalid NEF image data")
    try:
        with rawpy.imread(BytesIO(raw)) as source:
            width, height = source.sizes.width, source.sizes.height
            if width * height > media.MAX_PIXELS or max(width, height) > media.MAX_DIMENSION:
                raise media.MediaError(413, "Image exceeds 40 million pixels or 12000 pixels per side")
            rgb = source.postprocess(output_bps=8, use_camera_wb=True)
        return Image.fromarray(rgb)
    except (rawpy.LibRawError, OSError, ValueError) as exc:
        raise media.MediaError(422, "Invalid or unsupported NEF image data") from exc


def _remove_upload_files(document_id: int, keys: tuple[str, str, str]) -> None:
    # Only remove files staged for this document; a failed upload must not touch other media.
    root = media.storage_root()
    document_root = (root / "documents" / str(document_id)).resolve()
    for key in keys:
        path = (root / key).resolve()
        if path.is_relative_to(document_root):
            try:
                path.unlink(missing_ok=True)
            except OSError:
                LOG.warning("Could not remove rejected upload file %s", path, exc_info=True)


def _process_and_save(file: UploadFile, document_id: int, stem: str) -> tuple[str, str, str]:
    """Save original, web JPEG, and thumbnail. Returns (original_key, image_key, thumbnail_key)."""
    storage_root = media.storage_root()
    base = storage_root / "documents" / str(document_id)

    # Bound both file size and concurrent decodes before creating any media files.
    suffix = Path(file.filename or "upload").suffix or ".jpg"
    is_nef = suffix.lower() == ".nef"
    if not is_nef and suffix.lower() not in (".jpg", ".jpeg", ".png"):
        raise media.MediaError(415, "Only JPEG, PNG, and NEF pages are supported")
    # A process can hold at most two large uploads in memory at once without
    # keeping the document locked while other requests wait their turn.
    with IMAGE_PREPARATION_SLOTS:
        limit = MAX_NEF_BYTES if is_nef else media.MAX_UPLOAD_BYTES
        raw = file.file.read(limit + 1)
        if len(raw) > limit:
            raise media.MediaError(413, "NEF image exceeds the 64 MiB upload limit" if is_nef else "Image exceeds the 20 MiB upload limit")
        if is_nef:
            img = _decode_nef(raw)
        else:
            img = media.decode_photo(BytesIO(raw), file.content_type)

        # Unique storage names keep concurrent uploads from overwriting each other.
        storage_name = f"{stem}-{uuid4().hex}"
        orig_path = base / "originals" / f"{storage_name}{suffix}"
        img_path = base / "images" / f"{storage_name}.jpg"
        thumb_path = base / "thumbnails" / f"{storage_name}.jpg"
        paths = (orig_path, img_path, thumb_path)
        try:
            for directory in {path.parent for path in paths}:
                directory.mkdir(parents=True, exist_ok=True)
            orig_path.write_bytes(raw)
            media.save_derivatives(img, img_path, thumb_path)
        except Exception:
            # A failed conversion must not leave partial files behind.
            _remove_upload_files(document_id, tuple(path.relative_to(storage_root).as_posix() for path in paths))
            raise
        finally:
            img.close()

    def rel(p: Path) -> str:
        # Database keys use Linux-style separators even when uploads run on Windows.
        return p.relative_to(storage_root).as_posix()

    return rel(orig_path), rel(img_path), rel(thumb_path)


def upload_image(
    db: Session,
    document_id: int,
    file: UploadFile,
    position: int,
    page_label: str | None,
) -> DocumentImage:
    stem = Path(file.filename or "upload").stem
    # Decode and write before locking so large uploads do not serialize needlessly.
    original_key, image_key, thumbnail_key = _process_and_save(file, document_id, stem)
    keys = (original_key, image_key, thumbnail_key)

    # Hold the document lock only while checking OCR and committing the new page.
    try:
        document = db.scalar(
            select(Document)
            .where(Document.id == document_id, Document.deleted_at.is_(None))
            .with_for_update()
        )
        if document is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archive not found")
        active_job = db.scalar(
            select(OcrJob.id).where(
                OcrJob.document_id == document_id,
                OcrJob.status.in_(ocr_jobs.ACTIVE_STATUSES),
            ).limit(1)
        )
        if active_job is not None:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="OCR is active for this archive. Add images after it finishes.")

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
        old_pdf_key = document.ocr_pdf_key
        document.ocr_pdf_key = None
        db.commit()
    except IntegrityError as e:
        db.rollback()
        _remove_upload_files(document_id, keys)
        detail = str(e.orig)
        if "uq_document_images_document_position" in detail:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Position {position} is already taken in this archive")
        if "uq_document_images_document_filename" in detail:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"An image with filename '{stem}' already exists in this archive")
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Conflict inserting image")
    except Exception:
        db.rollback()
        _remove_upload_files(document_id, keys)
        raise
    # Remove the superseded file only after a successful commit; a failed upload
    # must leave the old PDF available.
    media.remove_searchable_pdf(old_pdf_key, document_id)
    db.refresh(image)
    return image


def get_image_file(db: Session, document_id: int, image_id: int, variant: str) -> tuple[Path, str]:
    document = db.get(Document, document_id)
    if document is None or document.deleted_at is not None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archive not found")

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
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archive not found")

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
    old_pdf_key = document.ocr_pdf_key if position_changing else None
    queue_replacement = False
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
        # A pending job will read the new order; only a published PDF needs
        # another job when no OCR is already queued.
        queue_replacement = bool(old_pdf_key) and not job_rows
    if "page_label" in data.model_fields_set:
        image.page_label = data.page_label

    try:
        if queue_replacement:
            ocr_jobs.queue_pdf_refresh(db, document_id, db.scalar(
                select(func.count()).select_from(DocumentImage).where(DocumentImage.document_id == document_id)
            ))
        db.commit()
    except IntegrityError as e:
        db.rollback()
        detail = str(e.orig)
        if "uq_document_images_document_position" in detail:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Position {data.position} is already taken in this archive")
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Conflict updating image")
    media.remove_searchable_pdf(old_pdf_key, document_id)
    db.refresh(image)
    return image


def update_ocr_region(db: Session, document_id: int, image_id: int, selection: OcrRegion) -> DocumentImage:
    # Serialize this decision with job creation so the worker cannot read a
    # crop that changes while it is processing the document.
    document = db.scalar(select(Document).where(
        Document.id == document_id, Document.deleted_at.is_(None),
    ).with_for_update())
    if document is None:
        raise HTTPException(status_code=404, detail="Archive not found")
    image = db.scalar(select(DocumentImage).where(
        DocumentImage.id == image_id, DocumentImage.document_id == document_id,
    ))
    if image is None:
        raise HTTPException(status_code=404, detail="Image not found")
    active = db.scalar(select(OcrJob.id).where(
        OcrJob.document_id == document_id,
        OcrJob.status.in_(ocr_jobs.ACTIVE_STATUSES),
    ).limit(1))
    if active is not None:
        raise HTTPException(status_code=409, detail="Wait for text recognition to finish before changing the crop")

    proposed = selection.model_dump()
    if image.ocr_region == proposed:
        return image
    old_pdf_key = document.ocr_pdf_key
    image.ocr_region = proposed
    image.ocr_text = None
    image.ocr_lines = None
    image.ocr_corrected = False
    image.ocr_corrected_lines = None
    document.ocr_pdf_key = None
    document.summary = None
    document.keywords = []
    # New uploads wait for the editor's confirmation; published documents
    # require a replacement PDF when their selected region changes.
    if old_pdf_key:
        total = db.scalar(select(func.count()).select_from(DocumentImage).where(
            DocumentImage.document_id == document_id,
        ))
        ocr_jobs.queue_pdf_refresh(db, document_id, total)
    db.commit()
    media.remove_searchable_pdf(old_pdf_key, document_id)
    db.refresh(image)
    return image


def save_transcript(db: Session, document_id: int, image_id: int, data: TranscriptUpdate) -> DocumentImage:
    document = db.scalar(select(Document).where(
        Document.id == document_id, Document.deleted_at.is_(None),
    ).with_for_update())
    if document is None:
        raise HTTPException(404, "Archive not found")
    image = db.scalar(select(DocumentImage).where(
        DocumentImage.id == image_id, DocumentImage.document_id == document_id,
    ))
    if image is None:
        raise HTTPException(404, "Image not found")
    # Lock active jobs as well: a worker claiming pending work must finish its
    # claim before this check. Corrections never race recognition/publication.
    active = db.scalars(select(OcrJob).where(
        OcrJob.document_id == document_id, OcrJob.status.in_(["pending", "processing"]),
    ).with_for_update()).all()
    if active:
        raise HTTPException(409, "OCR is queued or running. Wait for it to finish, then retry saving your transcript.")
    if image.ocr_text != data.expected_text:
        raise HTTPException(409, "This transcript changed since you opened it. Copy your edits, reload the page, and compare before saving.")
    if image.ocr_text == data.ocr_text:
        return image
    old_pdf_key = document.ocr_pdf_key
    previous = (transcript_lines.corrected_lines(image.ocr_corrected_lines) if image.ocr_corrected
                else transcript_lines.lines_from_ocr(image.ocr_lines))
    image.ocr_text = data.ocr_text
    image.ocr_corrected = True
    # Each corrected line keeps the scan position of the line it replaces, so the reader can
    # still point it out. The word positions are gone, so ocr_lines stays [] (reusable
    # completed work) and the searchable PDF remains unpublished (see worker).
    image.ocr_corrected_lines = transcript_lines.align(previous, data.ocr_text or "")
    image.ocr_lines = []
    document.ocr_pdf_key = None
    document.summary = None
    document.keywords = []
    document.updated_at = func.now()
    db.commit()
    media.remove_searchable_pdf(old_pdf_key, document_id)
    db.refresh(image)
    return image


def _renumber(db: Session, pages: list[DocumentImage]) -> None:
    # Positions are unique per document and the constraint is checked on every
    # row, so a direct swap would collide halfway through. Park each page first
    # at a distinct temporary position below both the lowest current position
    # and 1, so it can clash with neither an occupied nor a final (1..N) one.
    # Uploads and PATCH accept zero and negative positions, so "above the
    # highest" is not always free.
    start = min(min(page.position for page in pages), 1) - len(pages)
    for index, page in enumerate(pages):
        page.position = start + index
    db.flush()
    for number, page in enumerate(pages, start=1):
        page.position = number
    db.flush()


def reorder_images(db: Session, document_id: int, data: DocumentImageOrder) -> list[DocumentImage]:
    document = db.scalar(
        select(Document)
        .where(Document.id == document_id, Document.deleted_at.is_(None))
        .with_for_update()
    )
    if document is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archive not found")

    pages = list(db.scalars(
        select(DocumentImage)
        .where(DocumentImage.document_id == document_id)
        .order_by(DocumentImage.position)
    ).all())
    by_id = {page.id: page for page in pages}
    # The request must name every page exactly once, so nothing is silently dropped.
    if set(data.image_ids) != set(by_id):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="image_ids must list every page of this document exactly once",
        )
    ordered = [by_id[image_id] for image_id in data.image_ids]
    if ordered == pages:
        # Same order: at most close numbering gaps; the published PDF still matches.
        if [page.position for page in pages] != list(range(1, len(pages) + 1)):
            _renumber(db, pages)
            db.commit()
        return pages

    job_rows = db.scalars(
        select(OcrJob)
        .where(OcrJob.document_id == document_id, OcrJob.status.in_(["pending", "processing"]))
        .with_for_update()
    ).all()
    if any(job.status == "processing" for job in job_rows):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An OCR job is active for this document. Try again after it finishes.",
        )

    # Same rule as moving one page: hide the old PDF now; a pending job already
    # reads the new order, otherwise a published PDF needs a refresh job.
    old_pdf_key = document.ocr_pdf_key
    document.ocr_pdf_key = None
    _renumber(db, ordered)
    if old_pdf_key and not job_rows:
        ocr_jobs.queue_pdf_refresh(db, document_id, len(ordered))
    db.commit()

    media.remove_searchable_pdf(old_pdf_key, document_id)
    for page in ordered:
        db.refresh(page)
    return ordered


def delete_image(db: Session, document_id: int, image_id: int) -> None:
    document = db.scalar(
        select(Document)
        .where(Document.id == document_id, Document.deleted_at.is_(None))
        .with_for_update()
    )
    if document is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archive not found")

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

    # The old PDF must be hidden immediately; a new job covers only the pages
    # left after this deletion.
    old_pdf_key = document.ocr_pdf_key
    # Summaries describe the document's page set. A pdf_rebuild job reuses the
    # saved OCR lines and does not generate a new summary, so invalidate the old
    # one here rather than letting publication preserve a summary for deleted text.
    document.summary = None
    document.keywords = []
    # Split halves share one archived source; delete it only with the last page.
    source_key = image.original_key
    keys = (image.image_key, image.thumbnail_key)
    db.delete(image)
    document.ocr_pdf_key = None
    for job in job_rows:
        job.status = "cancelled"
        job.error = "Page deleted before OCR completed."
        job.finished_at = func.now()
    db.flush()
    source_in_use = db.scalar(select(func.count()).select_from(DocumentImage).where(
        DocumentImage.document_id == document_id,
        DocumentImage.original_key == source_key,
    ))
    if not source_in_use:
        keys += (source_key,)
    # Keep page numbers continuous (1..N); the remaining pages keep their order.
    remaining = list(db.scalars(
        select(DocumentImage)
        .where(DocumentImage.document_id == document_id)
        .order_by(DocumentImage.position)
    ).all())
    if remaining:
        _renumber(db, remaining)
    pages_remaining = len(remaining)
    # Assembly-time deletions need no OCR job. Rebuild only an already-published
    # PDF or replace the pending job that was cancelled above.
    if pages_remaining and (old_pdf_key or job_rows):
        ocr_jobs.queue_pdf_refresh(db, document_id, pages_remaining)
    db.commit()

    media.remove_searchable_pdf(old_pdf_key, document_id)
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
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archive not found")

    return list(
        db.scalars(
            select(DocumentImage)
            .where(DocumentImage.document_id == document_id)
            .order_by(DocumentImage.position)
        ).all()
    )
