"""Exercise API, database queue, filesystem, and OCR worker as one workflow."""

import io
import os
import subprocess
import sys
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.auth import ArchiveUser, allow_reader, require_user
from app.db import get_db
from app.main import app
from app.models import Document, DocumentImage, OcrJob


WORKER_DIR = Path(__file__).resolve().parents[2] / "worker"
FAKE_WORKER = """
import sys
import types

# A fake recognizer needs no OpenAI client; this also lets local backend-only
# environments run the same integration test without an API SDK installed.
if 'openai' not in sys.modules:
    stub = types.ModuleType('openai')
    stub.OpenAI = object
    sys.modules['openai'] = stub

import psycopg
from psycopg.rows import dict_row
from app import worker
from app.pipeline.hocr import Line, Word

class SyntheticEngine:
    def __init__(self, _key, **_document_help):
        self.page = 0

    def recognize(self, _path):
        self.page += 1
        word = ['Firstvoyage', 'Secondvoyage'][self.page - 1]
        return [Line(bbox=(20, 20, 260, 70), words=[Word(word, (25, 25, 250, 65))])]

worker.GeminiEngine = SyntheticEngine
with psycopg.connect(worker._database_url(), autocommit=True, row_factory=dict_row) as conn:
    worker._run_available(conn, worker.settings.ARCHIVE_MEDIA_ROOT)
"""


def _jpeg() -> io.BytesIO:
    # The test stores real image derivatives so PDF assembly reads actual files.
    data = io.BytesIO()
    Image.new("RGB", (800, 1200), "white").save(data, format="JPEG")
    data.seek(0)
    return data


def _run_worker(database_url: str, media_root: Path) -> None:
    # A separate process gives backend and worker their own `app` package, as
    # they have in Docker, while both share the test database and media root.
    env = os.environ.copy()
    env.update(
        DATABASE_URL=database_url,
        ARCHIVE_MEDIA_ROOT=str(media_root),
        PYTHONIOENCODING="utf-8",  # Worker progress logs contain Unicode arrows.
    )
    result = subprocess.run(
        [sys.executable, "-c", FAKE_WORKER], cwd=WORKER_DIR, env=env,
        capture_output=True, text=True, timeout=45, check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr


@pytest.fixture
def archive_flow(test_engine, private_media_root):
    # Commit real test rows: a separate worker connection must be able to see
    # them. The database itself is the isolated `<dev name>_test` database.
    session = Session(test_engine)
    created_ids = []
    app.dependency_overrides[get_db] = lambda: session
    app.dependency_overrides[require_user] = lambda: ArchiveUser("workflow", "editor@example.test")
    app.dependency_overrides[allow_reader] = lambda: ArchiveUser("workflow", "editor@example.test")
    with TestClient(app) as client:
        yield client, session, created_ids, private_media_root, test_engine.url.render_as_string(hide_password=False)

    # Remove only this test's rows, including jobs left pending by deletion.
    for document_id in created_ids:
        session.execute(text("DELETE FROM ocr_jobs WHERE document_id = :id"), {"id": document_id})
        session.execute(text("DELETE FROM document_images WHERE document_id = :id"), {"id": document_id})
        session.execute(text("DELETE FROM documents WHERE id = :id"), {"id": document_id})
    session.commit()
    session.close()
    app.dependency_overrides.clear()


def _document(client, created_ids, name: str) -> int:
    response = client.post("/api/documents", json={"reference": f"FLOW-{name}-{uuid4().hex}"})
    assert response.status_code == 201, response.text
    document_id = response.json()["id"]
    created_ids.append(document_id)
    return document_id


def _upload(client, document_id: int, filename: str, position: int) -> int:
    response = client.post(
        f"/api/documents/{document_id}/images",
        files={"file": (filename, _jpeg(), "image/jpeg")},
        data={"position": str(position)},
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_upload_worker_search_pdf_order_and_media_cleanup(archive_flow):
    client, session, created_ids, media_root, database_url = archive_flow
    document_id = _document(client, created_ids, "pages")
    first_id = _upload(client, document_id, "first.jpg", 1)
    second_id = _upload(client, document_id, "second.jpg", 2)

    # The API creates one pending job; the real worker claims it and writes
    # text, progress, and a two-page searchable PDF using synthetic OCR lines.
    queued = client.post(f"/api/documents/{document_id}/complete-upload")
    assert queued.status_code == 201
    assert queued.json()["pages_total"] == 2
    _run_worker(database_url, media_root)
    session.expire_all()
    job = session.get(OcrJob, queued.json()["id"])
    assert (job.status, job.pages_done, job.attempts) == ("done", 2, 1), job.error
    assert "Firstvoyage" in session.get(DocumentImage, first_id).ocr_text
    assert "Secondvoyage" in session.get(DocumentImage, second_id).ocr_text
    assert client.get("/api/documents", params={"q": "Secondvoyage"}).json()["items"][0]["id"] == document_id

    pdf = client.get(f"/api/documents/{document_id}/searchable-pdf")
    assert pdf.status_code == 200
    from pypdf import PdfReader
    pages = PdfReader(io.BytesIO(pdf.content)).pages
    assert len(pages) == 2
    assert "Firstvoyage" in pages[0].extract_text()
    assert "Secondvoyage" in pages[1].extract_text()

    # Deleting a page removes its three media files and the now-stale PDF.
    first = session.get(DocumentImage, first_id)
    paths = [media_root / key for key in (first.original_key, first.image_key, first.thumbnail_key)]
    old_pdf = media_root / session.get(Document, document_id).ocr_pdf_key
    assert client.delete(f"/api/documents/{document_id}/images/{first_id}").status_code == 204
    assert all(not path.exists() for path in paths)
    assert not old_pdf.exists()
    assert client.get(f"/api/documents/{document_id}/searchable-pdf").status_code == 404


def test_retry_then_cancel_on_document_delete(archive_flow):
    client, session, created_ids, media_root, database_url = archive_flow
    retry_id = _document(client, created_ids, "retry")
    image_id = _upload(client, retry_id, "retry.jpg", 1)
    queued = client.post(f"/api/documents/{retry_id}/complete-upload").json()

    # Missing image data causes a real worker failure and a pending retry.
    image = session.get(DocumentImage, image_id)
    image_path = media_root / image.image_key
    image_path.rename(image_path.with_suffix(".held"))
    _run_worker(database_url, media_root)
    session.expire_all()
    job = session.get(OcrJob, queued["id"])
    assert (job.status, job.attempts) == ("pending", 1)
    image_path.with_suffix(".held").rename(image_path)
    session.execute(text("UPDATE ocr_jobs SET started_at = now() - interval '31 seconds' WHERE id = :id"), {"id": job.id})
    session.commit()
    _run_worker(database_url, media_root)
    session.expire_all()
    assert session.get(OcrJob, job.id).status == "done", session.get(OcrJob, job.id).error

    # A pending job is removed with its document and never claimed.
    cancelled_id = _document(client, created_ids, "cancel")
    _upload(client, cancelled_id, "cancel.jpg", 1)
    pending_id = client.post(f"/api/documents/{cancelled_id}/complete-upload").json()["id"]
    assert client.delete(f"/api/documents/{cancelled_id}").status_code == 204
    _run_worker(database_url, media_root)
    session.expire_all()
    pending = session.get(OcrJob, pending_id)
    assert pending is None
    assert client.get(f"/api/documents/{cancelled_id}/searchable-pdf").status_code == 404


def test_archive_routes_reject_missing_session_before_creating_rows(archive_flow):
    client, session, _, _, _ = archive_flow
    # Drop the test principals; real authentication should stop a request
    # before document creation or media access reaches the database service.
    app.dependency_overrides.pop(require_user)
    app.dependency_overrides.pop(allow_reader)
    reference = f"DENIED-{uuid4().hex}"
    assert client.post("/api/documents", json={"reference": reference}).status_code == 401
    assert client.get("/api/documents").status_code == 401
    assert client.get("/api/documents/1/searchable-pdf").status_code == 401
    assert session.query(Document).filter_by(reference=reference).count() == 0


def test_correction_survives_real_worker_retry_and_invalidates_pdf(archive_flow):
    client, session, created_ids, media_root, database_url = archive_flow
    document_id = _document(client, created_ids, "corrected")
    image_id = _upload(client, document_id, "corrected.jpg", 1)
    client.post(f"/api/documents/{document_id}/complete-upload")
    _run_worker(database_url, media_root)
    session.expire_all()
    previous = session.get(DocumentImage, image_id).ocr_text
    response = client.put(f"/api/documents/{document_id}/images/{image_id}/transcript",
                          json={"ocr_text": "Correctedvoyage", "expected_text": previous})
    assert response.status_code == 200, response.text
    client.post(f"/api/documents/{document_id}/complete-upload")
    _run_worker(database_url, media_root)
    session.expire_all()
    assert session.get(DocumentImage, image_id).ocr_text == "Correctedvoyage"
    assert client.get(f"/api/documents/{document_id}/images").json()[0]["ocr_corrected"] is True
    assert client.get(f"/api/documents/{document_id}/searchable-pdf").status_code == 404
    assert client.get("/api/documents", params={"q": "Correctedvoyage"}).json()["items"][0]["id"] == document_id
