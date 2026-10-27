from fastapi import HTTPException, status
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.models import Document, DocumentImage, OcrJob

ACTIVE_STATUSES = ("pending", "processing")


def queue_job(db: Session, document_id: int, pages_total: int, engine: str = "gemini") -> OcrJob:
    # Keep the new job and its notification in the caller's transaction so the
    # worker only wakes after the page change is durable.
    job = OcrJob(
        document_id=document_id,
        engine=engine,
        status="pending",
        pages_total=pages_total,
        pages_done=0,
    )
    db.add(job)
    db.flush()
    db.execute(text("SELECT pg_notify('ocr_jobs', :payload)"), {"payload": str(job.id)})
    return job


def queue_pdf_refresh(db: Session, document_id: int, pages_total: int) -> OcrJob:
    # Saved positions let the worker skip completed pages. Legacy pages with
    # no positions still need OCR before the PDF can be rebuilt.
    missing_lines = db.scalar(
        select(func.count()).select_from(DocumentImage).where(
            DocumentImage.document_id == document_id,
            DocumentImage.ocr_lines.is_(None),
        )
    )
    if not missing_lines:
        engine = "pdf_rebuild"
    elif missing_lines < pages_total:
        engine = "incremental"
    else:
        engine = "gemini"
    return queue_job(db, document_id, pages_total, engine=engine)


def complete_upload(db: Session, document_id: int) -> tuple[OcrJob, bool]:
    # Lock the document so concurrent completion requests cannot create two jobs.
    document = db.scalar(
        select(Document)
        .where(Document.id == document_id, Document.deleted_at.is_(None))
        .with_for_update()
    )
    if document is None:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")

    # Reuse active work; completion is safe to repeat after a browser retry.
    existing = db.scalar(
        select(OcrJob)
        .where(OcrJob.document_id == document_id, OcrJob.status.in_(ACTIVE_STATUSES))
        .order_by(OcrJob.created_at.desc(), OcrJob.id.desc())
        .limit(1)
    )
    if existing is not None:
        db.commit()
        db.refresh(existing)
        return existing, False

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

    job = queue_pdf_refresh(db, document_id, pages_total)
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
