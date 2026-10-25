from fastapi import HTTPException, status
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.models import Document, DocumentImage, OcrJob

ACTIVE_STATUSES = ("pending", "processing")


def complete_upload(db: Session, document_id: int) -> tuple[OcrJob, bool]:
    # Lock the document so uploads, OCR claims, and completion requests agree on
    # whether pages belong to the active run or need a follow-up run.
    document = db.scalar(
        select(Document)
        .where(Document.id == document_id, Document.deleted_at.is_(None))
        .with_for_update()
    )
    if document is None:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")

    # A document with no uploaded pages has nothing useful for OCR to process.
    pages_total = db.scalar(
        select(func.count())
        .select_from(DocumentImage)
        .where(DocumentImage.document_id == document_id)
    )
    if not pages_total:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Upload at least one image before completing the document",
        )

    # Reuse a queued run and refresh its page count. If a run is already
    # processing, create one pending follow-up job for any newly uploaded pages.
    active_jobs = db.scalars(
        select(OcrJob)
        .where(OcrJob.document_id == document_id, OcrJob.status.in_(ACTIVE_STATUSES))
        .order_by(OcrJob.created_at.desc(), OcrJob.id.desc())
    ).all()
    pending = next((job for job in active_jobs if job.status == "pending"), None)
    processing = next((job for job in active_jobs if job.status == "processing"), None)

    if pending is not None:
        pending.pages_total = pages_total
        db.commit()
        db.refresh(pending)
        return pending, False

    if processing is not None and pages_total <= processing.pages_total:
        db.commit()
        db.refresh(processing)
        return processing, False

    # A previous PDF no longer covers the whole document when pages were added.
    document.ocr_pdf_key = None

    job = OcrJob(
        document_id=document_id,
        engine="gemini",
        status="pending",
        pages_total=pages_total,
        pages_done=0,
    )
    db.add(job)
    db.flush()
    # PostgreSQL delivers NOTIFY only when this transaction commits, so the
    # worker cannot wake up before the durable job row is visible.
    db.execute(text("SELECT pg_notify('ocr_jobs', :payload)"), {"payload": str(job.id)})
    db.commit()
    db.refresh(job)
    return job, True


def latest_job(db: Session, document_id: int) -> OcrJob:
    # Break timestamp ties by ID so the frontend always sees one latest attempt.
    job = db.scalar(
        select(OcrJob)
        .where(OcrJob.document_id == document_id)
        .order_by(OcrJob.created_at.desc(), OcrJob.id.desc())
        .limit(1)
    )
    if job is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="OCR job not found")
    return job
