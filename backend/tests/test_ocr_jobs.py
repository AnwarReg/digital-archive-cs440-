from app.models import Document, DocumentImage, OcrJob


def _document_with_pages(db_session, count: int = 2) -> Document:
    # Database rows are enough here; OCR file contents are tested by the worker.
    document = Document(reference=f"OCR-TEST-{count}")
    db_session.add(document)
    db_session.flush()
    for position in range(1, count + 1):
        db_session.add(
            DocumentImage(
                document_id=document.id,
                filename=f"page-{position}",
                position=position,
                original_key=f"documents/{document.id}/originals/{position}.tif",
                image_key=f"documents/{document.id}/images/{position}.jpg",
                thumbnail_key=f"documents/{document.id}/thumbnails/{position}.jpg",
            )
        )
    db_session.commit()
    return document


def test_complete_upload_creates_pending_job(client, db_session):
    document = _document_with_pages(db_session)

    response = client.post(f"/api/documents/{document.id}/complete-upload")

    assert response.status_code == 201
    body = response.json()
    assert body["document_id"] == document.id
    assert body["engine"] == "gemini"
    assert body["status"] == "pending"
    assert body["pages_total"] == 2
    assert body["pages_done"] == 0
    assert db_session.get(OcrJob, body["id"]) is not None


def test_complete_upload_only_ocr_pages_without_saved_lines(client, db_session):
    document = _document_with_pages(db_session)
    first = db_session.query(DocumentImage).filter_by(document_id=document.id, position=1).one()
    first.ocr_lines = []  # A blank recognized page still has a saved OCR result.
    first.ocr_text = ""
    db_session.commit()

    response = client.post(f"/api/documents/{document.id}/complete-upload")

    assert response.status_code == 201
    assert response.json()["engine"] == "incremental"
    assert response.json()["pages_total"] == 2


def test_complete_upload_with_all_saved_lines_only_rebuilds_pdf(client, db_session):
    document = _document_with_pages(db_session)
    for page in db_session.query(DocumentImage).filter_by(document_id=document.id):
        page.ocr_lines = []
    db_session.commit()

    response = client.post(f"/api/documents/{document.id}/complete-upload")

    assert response.status_code == 201
    assert response.json()["engine"] == "pdf_rebuild"


def test_complete_upload_reuses_pending_or_processing_job(client, db_session):
    document = _document_with_pages(db_session)
    first = client.post(f"/api/documents/{document.id}/complete-upload")
    first_id = first.json()["id"]

    repeated = client.post(f"/api/documents/{document.id}/complete-upload")
    assert repeated.status_code == 200
    assert repeated.json()["id"] == first_id

    job = db_session.get(OcrJob, first_id)
    job.status = "processing"
    db_session.commit()
    processing = client.post(f"/api/documents/{document.id}/complete-upload")
    assert processing.status_code == 200
    assert processing.json()["id"] == first_id


def test_completed_job_allows_new_attempt(client, db_session):
    document = _document_with_pages(db_session)
    first_id = client.post(f"/api/documents/{document.id}/complete-upload").json()["id"]
    job = db_session.get(OcrJob, first_id)
    job.status = "done"
    db_session.commit()

    second = client.post(f"/api/documents/{document.id}/complete-upload")
    assert second.status_code == 201
    assert second.json()["id"] != first_id
    assert client.get(f"/api/ocr-jobs/{document.id}").json()["status"] == "pending"


def test_complete_upload_requires_document_and_images(client, db_session):
    assert client.post("/api/documents/999999/complete-upload").status_code == 404
    document = _document_with_pages(db_session, count=0)
    response = client.post(f"/api/documents/{document.id}/complete-upload")
    assert response.status_code == 400


def test_get_latest_job_returns_progress_and_404(client, db_session):
    assert client.get("/api/ocr-jobs/999999").status_code == 404
    document = _document_with_pages(db_session)
    assert client.get(f"/api/ocr-jobs/{document.id}").status_code == 404

    job = OcrJob(
        document_id=document.id,
        engine="gemini",
        status="processing",
        pages_total=40,
        pages_done=12,
    )
    db_session.add(job)
    db_session.commit()
    response = client.get(f"/api/ocr-jobs/{document.id}")
    assert response.status_code == 200
    assert response.json() == {
        "status": "processing",
        "pages_done": 12,
        "pages_total": 40,
        "error": None,
    }
