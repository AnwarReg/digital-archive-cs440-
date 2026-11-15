from datetime import datetime, timezone

from app.auth import allow_reader, require_user
from app.main import app
from app.models import Document, DocumentImage, DocumentLocation, Location, OcrJob


def test_create_document(client):
    res = client.post(
        "/api/documents",
        json={"reference": "MS-1", "authors": ["Smith"], "year_from": 1850, "year_to": 1860},
    )
    assert res.status_code == 201
    body = res.json()
    assert isinstance(body["id"], int)
    assert body["reference"] == "MS-1"
    assert body["authors"] == ["Smith"]
    assert body["created_at"] is not None
    assert "deleted_at" not in body


def test_create_rejects_year_to_before_year_from(client):
    res = client.post(
        "/api/documents", json={"reference": "MS-1", "year_from": 1860, "year_to": 1850}
    )
    assert res.status_code == 422
    assert "year_to must be" in res.text


def test_create_rejects_empty_document(client):
    res = client.post("/api/documents", json={})
    assert res.status_code == 422


def test_get_document_returns_created_document(client):
    created = client.post(
        "/api/documents", json={"reference": "MS-2", "authors": ["Smith"]}
    ).json()

    res = client.get(f"/api/documents/{created['id']}")
    assert res.status_code == 200
    assert res.json() == created


def test_get_missing_document_returns_404(client):
    res = client.get("/api/documents/999999")
    assert res.status_code == 404


def test_get_document_returns_saved_ocr_summary(client, db_session):
    document = Document(reference="SUMMARY-READY", summary="A summary of the archival writing.")
    db_session.add(document)
    db_session.commit()

    response = client.get(f"/api/documents/{document.id}")

    assert response.status_code == 200
    assert response.json()["summary"] == document.summary


def test_get_soft_deleted_document_returns_404(client, db_session):
    doc = Document(reference="MS-3", deleted_at=datetime.now(timezone.utc))
    db_session.add(doc)
    db_session.commit()

    res = client.get(f"/api/documents/{doc.id}")
    assert res.status_code == 404


def test_searchable_pdf_download_requires_auth_and_uses_private_storage(client, db_session, private_media_root):
    # The browser receives PDF bytes, never the worker's private storage key.
    document = Document(reference="PDF-READY")
    db_session.add(document)
    db_session.flush()
    document.ocr_pdf_key = f"ocr/{document.id}/searchable-42.pdf"
    pdf_path = private_media_root / document.ocr_pdf_key
    pdf_path.parent.mkdir(parents=True)
    pdf_path.write_bytes(b"%PDF-1.4\nsynthetic test PDF")
    db_session.commit()
    url = f"/api/documents/{document.id}/searchable-pdf"

    response = client.get(url)
    assert response.status_code == 200
    assert response.content == b"%PDF-1.4\nsynthetic test PDF"
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["cache-control"] == "private, no-store"
    assert "attachment" in response.headers["content-disposition"]

    # Remove auth overrides to verify the route itself rejects anonymous access.
    authorized_user = app.dependency_overrides.pop(require_user)
    authorized_reader = app.dependency_overrides.pop(allow_reader)
    try:
        assert client.get(url).status_code == 401
    finally:
        app.dependency_overrides[require_user] = authorized_user
        app.dependency_overrides[allow_reader] = authorized_reader


def test_searchable_pdf_rejects_unready_deleted_and_unsafe_keys(client, db_session, private_media_root):
    # A malformed database key must never reveal another document's file.
    document = Document(reference="PDF-NOT-READY")
    db_session.add(document)
    db_session.commit()
    url = f"/api/documents/{document.id}/searchable-pdf"
    assert client.get(url).status_code == 404

    document.ocr_pdf_key = f"ocr/{document.id}/../../other.pdf"
    db_session.commit()
    assert client.get(url).status_code == 404

    document.ocr_pdf_key = f"ocr/{document.id}/missing.pdf"
    db_session.commit()
    assert client.get(url).status_code == 404

    document.deleted_at = datetime.now(timezone.utc)
    db_session.commit()
    assert client.get(url).status_code == 404
    assert client.get("/api/documents/999999/searchable-pdf").status_code == 404


def test_patch_updates_only_supplied_fields(client):
    created = client.post(
        "/api/documents",
        json={
            "reference": "PATCH-1",
            "authors": ["Original author"],
            "subjects": ["original subject"],
            "year_from": 1750,
            "year_to": 1760,
        },
    ).json()

    response = client.patch(
        f"/api/documents/{created['id']}", json={"authors": ["Updated author"]}
    )

    assert response.status_code == 200
    assert response.json()["authors"] == ["Updated author"]
    assert response.json()["reference"] == "PATCH-1"
    assert response.json()["subjects"] == ["original subject"]
    assert response.json()["year_from"] == 1750
    assert response.json()["year_to"] == 1760


def test_patch_subjects_replaces_the_entire_array(client):
    created = client.post(
        "/api/documents",
        json={"reference": "PATCH-SUBJECTS", "subjects": ["first", "second"]},
    ).json()

    response = client.patch(
        f"/api/documents/{created['id']}", json={"subjects": ["replacement"]}
    )

    assert response.status_code == 200
    assert response.json()["subjects"] == ["replacement"]


def test_patch_rejects_a_year_range_that_becomes_invalid(client):
    created = client.post(
        "/api/documents",
        json={"reference": "PATCH-YEARS", "year_from": 1750, "year_to": 1760},
    ).json()

    response = client.patch(f"/api/documents/{created['id']}", json={"year_from": 1770})

    assert response.status_code == 422


def test_patch_returns_404_for_missing_or_deleted_documents(client, db_session):
    deleted = Document(reference="PATCH-DELETED", deleted_at=datetime.now(timezone.utc))
    db_session.add(deleted)
    db_session.commit()

    assert client.patch("/api/documents/999999", json={"subjects": ["new"]}).status_code == 404
    assert client.patch(
        f"/api/documents/{deleted.id}", json={"subjects": ["new"]}
    ).status_code == 404


def test_delete_removes_document_and_hides_it_from_list(client, db_session):
    document = Document(reference="DELETE-ME")
    keep = Document(reference="KEEP-ME")
    db_session.add_all([document, keep])
    db_session.commit()

    response = client.delete(f"/api/documents/{document.id}")

    assert response.status_code == 204
    db_session.expire_all()
    assert db_session.get(Document, document.id) is None
    listed = client.get("/api/documents").json()
    assert [item["reference"] for item in listed["items"]] == ["KEEP-ME"]


def test_delete_document_removes_published_pdf(client, db_session, private_media_root):
    document = Document(reference="DELETE-PDF")
    db_session.add(document)
    db_session.flush()
    pdf = private_media_root / "ocr" / str(document.id) / "searchable-old.pdf"
    pdf.parent.mkdir(parents=True)
    pdf.write_bytes(b"%PDF-1.4 old")
    document.ocr_pdf_key = f"ocr/{document.id}/{pdf.name}"
    db_session.commit()

    assert client.delete(f"/api/documents/{document.id}").status_code == 204
    db_session.expire_all()
    assert db_session.get(Document, document.id) is None
    assert not pdf.exists()


def test_delete_removes_pending_ocr_job(client, db_session):
    document = Document(reference="DELETE-OCR")
    db_session.add(document)
    db_session.flush()
    job = OcrJob(document_id=document.id, engine="test")
    db_session.add(job)
    db_session.commit()
    job_id = job.id

    response = client.delete(f"/api/documents/{document.id}")

    assert response.status_code == 204
    db_session.expire_all()
    assert db_session.get(OcrJob, job_id) is None


def test_delete_waits_for_processing_ocr(client, db_session):
    document = Document(reference="PROCESSING-DELETE")
    db_session.add(document)
    db_session.flush()
    job = OcrJob(document_id=document.id, engine="test", status="processing")
    db_session.add(job)
    db_session.commit()

    response = client.delete(f"/api/documents/{document.id}")

    assert response.status_code == 409
    assert db_session.get(Document, document.id) is not None
    assert db_session.get(OcrJob, job.id) is not None


def test_delete_removes_pages_links_and_all_document_media(client, db_session, private_media_root):
    document = Document(reference="REMOVE-ALL")
    place = Location(name="Kept place")
    db_session.add_all([document, place])
    db_session.flush()
    db_session.add(DocumentLocation(document_id=document.id, location_id=place.id))
    keys = []
    for category in ("originals", "images", "thumbnails"):
        path = private_media_root / "documents" / str(document.id) / category / "page.jpg"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"image")
        keys.append(path.relative_to(private_media_root).as_posix())
    image = DocumentImage(document_id=document.id, filename="page.jpg", position=1,
                          original_key=keys[0], image_key=keys[1], thumbnail_key=keys[2])
    db_session.add(image)
    db_session.commit()
    document_id, image_id, place_id = document.id, image.id, place.id

    assert client.delete(f"/api/documents/{document_id}").status_code == 204
    db_session.expire_all()
    assert db_session.get(Document, document_id) is None
    assert db_session.get(DocumentImage, image_id) is None
    assert db_session.get(DocumentLocation, (document_id, place_id)) is None
    assert db_session.get(Location, place_id) is not None
    assert not (private_media_root / "documents" / str(document_id)).exists()


def test_delete_returns_404_for_unknown_document(client):
    assert client.delete("/api/documents/999999").status_code == 404


def test_deleted_reference_can_be_reused(client):
    original = client.post("/api/documents", json={"reference": "REUSE-AFTER-DELETE"})
    original_id = original.json()["id"]

    assert client.delete(f"/api/documents/{original_id}").status_code == 204
    replacement = client.post("/api/documents", json={"reference": "REUSE-AFTER-DELETE"})

    assert replacement.status_code == 201
    assert replacement.json()["id"] != original_id


def test_delete_returns_404_for_already_deleted_document(client, db_session):
    document = Document(reference="ALREADY-DELETED", deleted_at=datetime.now(timezone.utc))
    db_session.add(document)
    db_session.commit()

    assert client.delete(f"/api/documents/{document.id}").status_code == 404


def test_create_duplicate_reference_returns_conflict(client):
    payload = {"reference": "DUPLICATE-1", "authors": ["Smith"]}
    first = client.post("/api/documents", json=payload)
    duplicate = client.post("/api/documents", json=payload)

    assert first.status_code == 201
    assert duplicate.status_code == 409
    assert duplicate.json()["detail"] == "A document with this reference already exists."


def test_deleted_document_reference_can_be_reused(client, db_session):
    original = client.post("/api/documents", json={"reference": "REUSE-DELETED"})
    assert original.status_code == 201
    original_id = original.json()["id"]

    assert client.delete(f"/api/documents/{original_id}").status_code == 204
    replacement = client.post("/api/documents", json={"reference": "REUSE-DELETED"})

    assert replacement.status_code == 201
    assert replacement.json()["id"] != original_id
    # Main now removes the record permanently; its reference must still be reusable.
    assert db_session.get(Document, original_id) is None
    assert [item["reference"] for item in client.get("/api/documents").json()["items"]] == ["REUSE-DELETED"]


def test_list_documents_is_paginated_and_excludes_soft_deleted(client, db_session):
    for index in range(8):
        db_session.add(Document(reference=f"LIST-{index:02d}"))
    db_session.add(
        Document(reference="LIST-DELETED", deleted_at=datetime.now(timezone.utc))
    )
    db_session.commit()

    first_page = client.get("/api/documents?page=1&page_size=6")
    second_page = client.get("/api/documents?page=2&page_size=6")

    assert first_page.status_code == 200
    assert first_page.json()["total"] == 8
    assert first_page.json()["page"] == 1
    assert first_page.json()["page_size"] == 6
    assert len(first_page.json()["items"]) == 6
    assert second_page.status_code == 200
    assert second_page.json()["total"] == 8
    assert second_page.json()["page"] == 2
    assert len(second_page.json()["items"]) == 2
    assert all(item["reference"] != "LIST-DELETED" for item in first_page.json()["items"])
    assert all(item["reference"] != "LIST-DELETED" for item in second_page.json()["items"])
