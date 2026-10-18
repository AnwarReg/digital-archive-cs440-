from datetime import datetime, timezone

from app.models import Document, OcrJob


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
    assert body["updated_by"] == "editor@example.test"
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


def test_get_soft_deleted_document_returns_404(client, db_session):
    doc = Document(reference="MS-3", deleted_at=datetime.now(timezone.utc))
    db_session.add(doc)
    db_session.commit()

    res = client.get(f"/api/documents/{doc.id}")
    assert res.status_code == 404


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
    assert response.json()["updated_by"] == "editor@example.test"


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


def test_delete_soft_deletes_and_hides_document_from_list(client, db_session):
    document = Document(reference="DELETE-ME")
    keep = Document(reference="KEEP-ME")
    db_session.add_all([document, keep])
    db_session.commit()

    response = client.delete(f"/api/documents/{document.id}")

    assert response.status_code == 204
    assert db_session.get(Document, document.id).deleted_at is not None
    listed = client.get("/api/documents").json()
    assert [item["reference"] for item in listed["items"]] == ["KEEP-ME"]


def test_delete_cancels_pending_ocr_job(client, db_session):
    document = Document(reference="DELETE-OCR")
    db_session.add(document)
    db_session.flush()
    job = OcrJob(document_id=document.id, engine="test")
    processing_job = OcrJob(document_id=document.id, engine="test", status="processing")
    db_session.add_all([job, processing_job])
    db_session.commit()
    job_id = job.id

    response = client.delete(f"/api/documents/{document.id}")

    assert response.status_code == 204
    db_session.expire_all()
    cancelled_job = db_session.get(OcrJob, job_id)
    assert cancelled_job.status == "cancelled"
    assert cancelled_job.error == "Document deleted before OCR started."
    assert processing_job.status == "processing"


def test_delete_returns_404_for_unknown_document(client):
    assert client.delete("/api/documents/999999").status_code == 404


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
