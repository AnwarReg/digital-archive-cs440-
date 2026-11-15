from fastapi.testclient import TestClient

from app.auth import ArchiveUser, allow_reader, require_user
from app.db import get_db
from app.main import app
from app.services import ocr_jobs


def test_ocr_job_routes_shape_and_status(monkeypatch):
    # Route behavior can be checked without PostgreSQL while local Docker is down.
    job = {
        "id": 8,
        "document_id": 4,
        "engine": "gemini",
        "status": "processing",
        "pages_done": 12,
        "pages_total": 40,
        "error": None,
    }
    created = True

    def complete_upload(_db, _document_id):
        return job, created

    monkeypatch.setattr(ocr_jobs, "complete_upload", complete_upload)
    monkeypatch.setattr(ocr_jobs, "latest_job", lambda _db, _document_id: job)
    app.dependency_overrides[get_db] = lambda: None
    app.dependency_overrides[require_user] = lambda: ArchiveUser("user_test", "editor@example.test")
    app.dependency_overrides[allow_reader] = lambda: ArchiveUser("user_test", "editor@example.test")
    try:
        with TestClient(app) as client:
            first = client.post("/api/documents/4/complete-upload")
            assert first.status_code == 201
            assert first.json()["id"] == 8

            created = False
            repeated = client.post("/api/documents/4/complete-upload")
            assert repeated.status_code == 200
            assert repeated.json()["id"] == 8

            progress = client.get("/api/ocr-jobs/4")
            assert progress.status_code == 200
            assert progress.json() == {
                "status": "processing",
                "pages_done": 12,
                "pages_total": 40,
                "error": None,
            }
    finally:
        app.dependency_overrides.clear()
