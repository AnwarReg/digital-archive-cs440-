from datetime import datetime, timezone

import pytest
from sqlalchemy import func, select

from app.models import Document, DocumentLocation, Location, LocationImage


@pytest.fixture
def parents(db_session):
    documents = [Document(reference=f"LINK-{i}", updated_by="original@example.test") for i in range(2)]
    locations = [Location(name=f"Place {i}") for i in range(2)]
    db_session.add_all(documents + locations)
    db_session.commit()
    return documents, locations


def test_many_to_many_and_unlink(client, db_session, parents):
    documents, locations = parents
    d, other = documents
    a, b = locations
    photo = LocationImage(location_id=a.id, position=1, image_key="private/full", thumbnail_key="private/thumb")
    db_session.add(photo)
    db_session.commit()
    before = d.updated_at
    for document, location in [(d, a), (d, b), (other, a)]:
        response = client.post(f"/api/documents/{document.id}/locations", json={"location_id": location.id})
        assert response.status_code == 201
        assert response.json() == {"document_id": document.id, "location_id": location.id}
    db_session.refresh(d)
    assert d.updated_by == "editor@example.test"
    assert d.updated_at > before
    assert client.get(f"/api/documents/{d.id}").json()["locations"] == [
        {"id": a.id, "name": a.name}, {"id": b.id, "name": b.name}]
    assert client.get(f"/api/locations/{a.id}").json()["documents"] == [
        {"id": d.id, "reference": d.reference}, {"id": other.id, "reference": other.reference}]
    changed_at = d.updated_at
    assert client.post(f"/api/documents/{d.id}/locations", json={"location_id": a.id}).status_code == 409
    db_session.refresh(d)
    assert d.updated_at == changed_at
    assert db_session.scalar(select(func.count()).select_from(DocumentLocation)) == 3
    response = client.delete(f"/api/documents/{d.id}/locations/{a.id}")
    assert response.status_code == 204 and response.content == b""
    db_session.refresh(d)
    assert d.updated_at > changed_at
    changed_at = d.updated_at
    assert client.delete(f"/api/documents/{d.id}/locations/{a.id}").status_code == 204
    db_session.refresh(d)
    assert d.updated_at == changed_at
    assert client.get(f"/api/documents/{d.id}").json()["locations"] == [{"id": b.id, "name": b.name}]
    assert client.get(f"/api/locations/{a.id}").json()["documents"] == [{"id": other.id, "reference": other.reference}]
    assert db_session.get(LocationImage, photo.id) is not None
    assert db_session.get(Document, d.id).deleted_at is None
    assert db_session.get(Location, a.id).deleted_at is None


@pytest.mark.parametrize("method", ["post", "delete"])
@pytest.mark.parametrize("parent,state", [("document", "missing"), ("location", "missing"),
                                          ("document", "deleted"), ("location", "deleted")])
def test_unavailable_parents(client, db_session, parents, method, parent, state):
    documents, locations = parents
    d, location = documents[0], locations[0]
    db_session.add(DocumentLocation(document_id=d.id, location_id=location.id))
    db_session.commit()
    document_id, location_id = d.id, location.id
    if state == "deleted":
        (d if parent == "document" else location).deleted_at = datetime.now(timezone.utc)
        db_session.commit()
    elif parent == "document":
        document_id = 999999
    else:
        location_id = 999999
    before = d.updated_at
    path = f"/api/documents/{document_id}/locations"
    response = (client.post(path, json={"location_id": location_id}) if method == "post"
                else client.delete(f"{path}/{location_id}"))
    assert response.status_code == 404
    db_session.refresh(d)
    assert d.updated_at == before
    assert db_session.get(DocumentLocation, (d.id, location.id)) is not None


def test_detail_excludes_deleted_locations(client, db_session, parents):
    documents, locations = parents
    d, location = documents[0], locations[0]
    db_session.add(DocumentLocation(document_id=d.id, location_id=location.id))
    location.deleted_at = datetime.now(timezone.utc)
    db_session.commit()
    assert client.get(f"/api/documents/{d.id}").json()["locations"] == []
    assert db_session.get(DocumentLocation, (d.id, location.id)) is not None


@pytest.mark.parametrize("payload", [{}, {"location_id": 0}, {"location_id": -1},
                                      {"location_id": True}, {"location_id": "1"},
                                      {"location_id": 1.5}, {"location_id": None},
                                      {"location_id": 1, "updated_by": "forged"}])
def test_invalid_payload(client, payload):
    assert client.post("/api/documents/1/locations", json=payload).status_code == 422


@pytest.mark.parametrize("value", ["0", "-1", "abc", "1.2"])
def test_invalid_paths(client, value):
    assert client.post(f"/api/documents/{value}/locations", json={"location_id": 1}).status_code == 422
    assert client.delete(f"/api/documents/{value}/locations/1").status_code == 422
    assert client.delete(f"/api/documents/1/locations/{value}").status_code == 422
