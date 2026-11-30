"""Claim durable PostgreSQL jobs and run the imported OCR pipeline."""

import logging
import os
import time
from pathlib import Path, PurePosixPath
from tempfile import TemporaryDirectory

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from app.config import settings
from app.pipeline.build import process_images, rebuild_pdf, recognize_image
from app.pipeline.engines import GeminiEngine
from app.pipeline.hocr import Line, lines_from_json, lines_to_json

LOG = logging.getLogger(__name__)
MAX_ATTEMPTS = 3
JOB_CHANNEL = "ocr_jobs"


class DocumentDeletedError(Exception):
    """Raised when a document is soft-deleted while its OCR job is running."""


def _database_url() -> str:
    """Psycopg needs a plain PostgreSQL URL, not SQLAlchemy's driver suffix."""
    url = settings.DATABASE_URL
    if url.startswith("postgresql+psycopg://"):
        return "postgresql://" + url.split("://", 1)[1]
    if url.startswith("postgresql://"):
        return url
    raise ValueError("DATABASE_URL must use PostgreSQL and the psycopg driver")


def _media_file(root: Path, key: str) -> Path:
    """Resolve a database key only inside the private media directory."""
    relative = PurePosixPath(key)
    if not relative.parts or relative.is_absolute() or ".." in relative.parts or "\\" in key or ":" in relative.parts[0]:
        raise ValueError("Invalid archive image key")
    path = (root / Path(*relative.parts)).resolve()
    if not path.is_relative_to(root.resolve()) or not path.is_file():
        raise ValueError("Archive image is missing or outside the media directory")
    return path


def _claim_job(conn: psycopg.Connection) -> dict | None:
    # A locked row can only be claimed by one worker, even if we scale later.
    with conn.transaction():
        return conn.execute(
            """
            WITH next_job AS (
                SELECT job.id FROM ocr_jobs AS job
                JOIN documents AS document ON document.id = job.document_id
                WHERE job.status = 'pending'
                  AND document.deleted_at IS NULL
                  AND (job.started_at IS NULL OR job.started_at <= now() - interval '30 seconds')
                ORDER BY job.created_at, job.id
                FOR UPDATE SKIP LOCKED
                LIMIT 1
            )
            UPDATE ocr_jobs AS job
            SET status = 'processing', started_at = now(), finished_at = NULL,
                attempts = attempts + 1, pages_done = 0, error = NULL
            FROM next_job
            WHERE job.id = next_job.id
            RETURNING job.id, job.document_id, job.engine, job.pages_total, job.attempts
            """
        ).fetchone()


def _ensure_document_active(conn: psycopg.Connection, document_id: int) -> None:
    row = conn.execute(
        "SELECT deleted_at FROM documents WHERE id = %s",
        (document_id,),
    ).fetchone()
    if row is None or row["deleted_at"] is not None:
        raise DocumentDeletedError(f"Document {document_id} was deleted during OCR")


def _record_cancelled(conn: psycopg.Connection, job: dict) -> None:
    with conn.transaction():
        conn.execute(
            """UPDATE ocr_jobs SET status = 'cancelled', error = %s, finished_at = now()
               WHERE id = %s AND status = 'processing'""",
            ("Document deleted during OCR processing.", job["id"]),
        )


def _record_page(
    conn: psycopg.Connection, job_id: int, image_id: int,
    page_num: int, text: str, lines: list[Line],
) -> None:
    # Commit text and its positions together so a later rebuild never mixes
    # a new transcript with an old PDF text layer.
    with conn.transaction():
        conn.execute(
            "UPDATE document_images SET ocr_text = %s, ocr_lines = %s, updated_at = now() WHERE id = %s AND NOT ocr_corrected",
            (text, Jsonb(lines_to_json(lines)), image_id),
        )
        conn.execute(
            "UPDATE ocr_jobs SET pages_done = %s WHERE id = %s",
            (page_num, job_id),
        )


def _record_rebuild_page(conn: psycopg.Connection, job_id: int, page_num: int) -> None:
    with conn.transaction():
        conn.execute(
            "UPDATE ocr_jobs SET pages_done = %s WHERE id = %s",
            (page_num, job_id),
        )


def _gemini_for_document(conn: psycopg.Connection, document_id: int, media_root: Path) -> GeminiEngine:
    """A Gemini engine that knows the editor's notes and the example chosen for this document, if any."""
    row = conn.execute(
        """SELECT d.ocr_notes, e.image_key AS example_key, e.text AS example_text
           FROM documents d LEFT JOIN ocr_examples e ON e.id = d.ocr_example_id WHERE d.id = %s""",
        (document_id,),
    ).fetchone()
    notes = row["ocr_notes"] if row else None
    example = None
    if row and row["example_key"] and (row["example_text"] or "").strip():
        try:
            example = (_media_file(media_root, row["example_key"]), row["example_text"])
        except ValueError:
            # A missing example image must not stop the document being read; the shared examples are used.
            print(f"  [examples] example image for document {document_id} is missing; using the shared examples")
    return GeminiEngine(settings.OPENROUTER_KEY, notes=notes, example=example)


def _process_job(conn: psycopg.Connection, job: dict, media_root: Path) -> None:
    # Job rows determine order and paths; no client-supplied filesystem path is used.
    _ensure_document_active(conn, job["document_id"])
    if job["engine"].lower() not in ("gemini", "pdf_rebuild", "incremental"):
        raise ValueError(f"Unsupported OCR engine: {job['engine']}")
    rows = conn.execute(
        "SELECT id, image_key, ocr_lines, ocr_region, ocr_corrected FROM document_images WHERE document_id = %s ORDER BY position, id",
        (job["document_id"],),
    ).fetchall()
    if not rows or len(rows) != job["pages_total"]:
        raise ValueError("OCR job page count does not match uploaded images")
    paths = [_media_file(media_root, row["image_key"]) for row in rows]
    has_corrections = any(row.get("ocr_corrected", False) for row in rows)

    # Build on the same mount; publish only the complete searchable PDF.
    pdf_key = f"ocr/{job['document_id']}/searchable-{job['id']}.pdf"
    pdf_path = media_root / pdf_key
    pdf_path.parent.mkdir(parents=True, exist_ok=True)
    if not pdf_path.parent.resolve().is_relative_to(media_root.resolve()):
        raise ValueError("OCR output directory is outside the media mount")
    engine = None
    with TemporaryDirectory(prefix=".ocr-", dir=pdf_path.parent) as temp_dir:
        temp = Path(temp_dir)

        if job["engine"].lower() == "pdf_rebuild":
            if any(row["ocr_lines"] is None for row in rows):
                raise ValueError("Page has no saved OCR lines; a full OCR job is required")
            def rebuilt(page_num: int) -> None:
                _ensure_document_active(conn, job["document_id"])
                _record_rebuild_page(conn, job["id"], page_num)

            rebuild_pdf(
                image_paths=paths,
                line_sets=[lines_from_json(row["ocr_lines"]) for row in rows],
                output_pdf=temp / "searchable.pdf",
                render_dpi=settings.RENDER_DPI,
                font_path=settings.FONT_PATH,
                visible=settings.TEXT_LAYER_VISIBLE,
                on_page_complete=rebuilt,
            )
        elif job["engine"].lower() == "incremental" or has_corrections:
            # A retry may find more completed pages than the first attempt.
            # Only rows without saved lines need another model call.
            line_sets = [
                [] if row.get("ocr_corrected", False) else
                lines_from_json(row["ocr_lines"]) if row["ocr_lines"] is not None else None
                for row in rows
            ]
            completed = sum(lines is not None for lines in line_sets)
            _record_rebuild_page(conn, job["id"], completed)
            engine = _gemini_for_document(conn, job["document_id"], media_root) if completed < len(rows) else None

            for index, (row, image_path) in enumerate(zip(rows, paths, strict=True)):
                if line_sets[index] is not None:
                    continue
                _ensure_document_active(conn, job["document_id"])
                if engine is None:
                    raise ValueError("Missing OCR engine for an unprocessed page")
                page_text, lines = recognize_image(
                    image_path, engine,
                    before_ocr=lambda: _ensure_document_active(conn, job["document_id"]),
                    ocr_region=row.get("ocr_region"),
                )
                completed += 1
                _record_page(conn, job["id"], row["id"], completed, page_text, lines)
                line_sets[index] = lines

            # The current database order supplies every PDF page, while only
            # the missing pages above were sent to Gemini.
            if any(lines is None for lines in line_sets):
                raise ValueError("Incremental OCR left an unprocessed page")
            rebuild_pdf(
                image_paths=paths,
                line_sets=line_sets,
                output_pdf=temp / "searchable.pdf",
                render_dpi=settings.RENDER_DPI,
                font_path=settings.FONT_PATH,
                visible=settings.TEXT_LAYER_VISIBLE,
                on_page_complete=lambda _page: _ensure_document_active(conn, job["document_id"]),
            )
        else:
            engine = _gemini_for_document(conn, job["document_id"], media_root)

            def save_page(page_num: int, text: str, lines: list[Line]) -> None:
                _ensure_document_active(conn, job["document_id"])
                _record_page(conn, job["id"], rows[page_num - 1]["id"], page_num, text, lines)

            process_images(
                image_paths=paths,
                output_pdf=temp / "searchable.pdf",
                output_txt=temp / "transcription.txt",
                engine=engine,
                render_dpi=settings.RENDER_DPI,
                font_path=settings.FONT_PATH,
                visible=settings.TEXT_LAYER_VISIBLE,
                on_page_complete=save_page,
                before_ocr=lambda: _ensure_document_active(conn, job["document_id"]),
                ocr_regions=[row.get("ocr_region") for row in rows],
            )
        _ensure_document_active(conn, job["document_id"])
        os.replace(temp / "searchable.pdf", pdf_path)

    # Corrected text has no matching word coordinates. Never publish a PDF
    # with missing/obsolete text for those pages, including on future retries.
    if has_corrections:
        pdf_path.unlink(missing_ok=True)

    # The database never points to a partially written PDF.
    summary = None
    if job["engine"].lower() in ("gemini", "incremental"):
        text_rows = conn.execute(
            "SELECT ocr_text FROM document_images WHERE document_id = %s ORDER BY position, id",
            (job["document_id"],),
        ).fetchall()
        transcription = "\n\n".join(row["ocr_text"] or "" for row in text_rows).strip()
    else:
        transcription = ""
    keywords = None
    if transcription:
        try:
            _ensure_document_active(conn, job["document_id"])
            # One call describes the whole document: its summary and its keywords.
            describer = engine if engine is not None else GeminiEngine(settings.OPENROUTER_KEY)
            describe = getattr(describer, "describe", None)
            summarize = getattr(describer, "summarize", None)
            if callable(describe):
                summary, keywords = describe(transcription)
            elif callable(summarize):
                summary = summarize(transcription)
        except Exception:
            # OCR and the searchable PDF remain useful if the optional summary call fails.
            LOG.warning("Summary generation failed for document %s", job["document_id"])
    try:
        with conn.transaction():
            document = conn.execute(
                "SELECT id FROM documents WHERE id = %s AND deleted_at IS NULL FOR UPDATE",
                (job["document_id"],),
            ).fetchone()
            if document is None:
                raise DocumentDeletedError(
                    f"Document {job['document_id']} was deleted before OCR completed"
                )
            conn.execute(
                "UPDATE documents SET ocr_pdf_key = %s, summary = COALESCE(%s, summary), "
                "keywords = COALESCE(%s::varchar[], keywords), updated_at = now() WHERE id = %s AND deleted_at IS NULL",
                (None if has_corrections else pdf_key, summary, keywords, job["document_id"]),
            )
            conn.execute(
                "UPDATE ocr_jobs SET status = 'done', finished_at = now(), error = NULL WHERE id = %s AND status = 'processing'",
                (job["id"],),
            )
    except DocumentDeletedError:
        pdf_path.unlink(missing_ok=True)
        raise


def _record_failure(conn: psycopg.Connection, job: dict, error: Exception) -> None:
    # Back off using started_at because the current schema has no scheduled-at column.
    status = "pending" if job["attempts"] < MAX_ATTEMPTS else "failed"
    with conn.transaction():
        document = conn.execute(
            "SELECT deleted_at FROM documents WHERE id = %s FOR UPDATE",
            (job["document_id"],),
        ).fetchone()
        if document is None or document["deleted_at"] is not None:
            conn.execute(
                """UPDATE ocr_jobs SET status = 'cancelled', error = %s, finished_at = now()
                   WHERE id = %s AND status = 'processing'""",
                ("Document deleted during OCR processing.", job["id"]),
            )
            return
        conn.execute(
            """UPDATE ocr_jobs SET status = %s, error = %s,
               finished_at = CASE WHEN %s = 'failed' THEN now() ELSE NULL END
               WHERE id = %s""",
            (status, str(error)[:2000], status, job["id"]),
        )


def _run_available(conn: psycopg.Connection, media_root: Path) -> bool:
    # Drain jobs after each wake-up, including jobs queued while we were busy.
    processed = False
    while job := _claim_job(conn):
        processed = True
        try:
            _process_job(conn, job, media_root)
            LOG.info("OCR job %s completed", job["id"])
        except DocumentDeletedError:
            _record_cancelled(conn, job)
            LOG.info("OCR job %s cancelled because its document was deleted", job["id"])
        except Exception as error:
            LOG.exception("OCR job %s failed", job["id"])
            _record_failure(conn, job, error)
    return processed


def main() -> None:
    logging.basicConfig(level=logging.INFO)
    media_root = settings.ARCHIVE_MEDIA_ROOT.resolve(strict=True)
    if not media_root.is_dir() or not settings.OPENROUTER_KEY:
        raise RuntimeError("OCR media directory and OpenRouter key are required")
    url = _database_url()

    # LISTEN is only a wake-up signal; periodic polling also catches missed events.
    while True:
        try:
            with psycopg.connect(url, autocommit=True, row_factory=dict_row) as conn:
                with psycopg.connect(url, autocommit=True) as listener:
                    listener.execute(f"LISTEN {JOB_CHANNEL}")
                    idle_logged = False
                    while True:
                        # Log once per idle stretch so an empty queue is observable
                        # without filling production logs every polling interval.
                        if _run_available(conn, media_root):
                            idle_logged = False
                        elif not idle_logged:
                            LOG.info("OCR queue is empty; waiting for jobs")
                            idle_logged = True
                        for _ in listener.notifies(timeout=settings.OCR_POLL_SECONDS, stop_after=1):
                            break
        except psycopg.OperationalError:
            LOG.exception("Database connection lost; reconnecting")
            time.sleep(5)


if __name__ == "__main__":
    main()
