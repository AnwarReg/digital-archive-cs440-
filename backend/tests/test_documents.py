from datetime import datetime, timezone

from app.models import Document


def test_create_document(client):
    res = client.post(
        "/api/documents",
        json={"reference": "MS-1", "author": "Smith", "year_from": 1850, "year_to": 1860},
    )
    assert res.status_code == 201
    body = res.json()
    assert isinstance(body["id"], int)
    assert body["reference"] == "MS-1"
    assert body["author"] == "Smith"
    assert body["created_at"] is not None
    assert body["updated_by"] is None  # set from the signed-in user once auth exists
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
        "/api/documents", json={"reference": "MS-2", "description": "Land sale letter"}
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
