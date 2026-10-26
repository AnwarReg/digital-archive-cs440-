from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from sqlalchemy.exc import IntegrityError

from app.models import Location, LocationImage
from app.schemas.location import LocationCreate
from app.services.locations import create_location


def test_create_and_list(client, db_session):
    assert client.get("/api/locations").json() == []
    minimal = client.post("/api/locations", json={"name": "  Zeta  "})
    assert minimal.status_code == 201
    data = minimal.json()
    assert data["name"] == "Zeta"
    assert data["id"] and data["created_at"] and data["updated_at"]
    assert data["thumbnail"] is None
    assert data["kind"] is None and data["latitude"] is None
    payload = dict(name="Alpha", kind="custom kind", region="Test region",
                   modern_name="Modern Alpha", description="Synthetic place",
                   latitude=0, longitude=0)
    full = client.post("/api/locations", json=payload)
    assert full.status_code == 201
    assert all(full.json()[key] == value for key, value in payload.items())
    db_session.add(LocationImage(location_id=data["id"], position=1,
                                 image_key="private/full.jpg", thumbnail_key="private/thumb.jpg"))
    db_session.commit()
    rows = client.get("/api/locations").json()
    assert [row["name"] for row in rows] == ["Alpha", "Zeta"]
    assert rows == client.get("/api/locations?has_coordinates=false").json()
    assert [row["name"] for row in client.get("/api/locations?has_coordinates=true").json()] == ["Alpha"]
    assert "private/" not in str(rows)
    assert all(not key.endswith("_key") for row in rows for key in row)
    db_session.expire_all()
    assert db_session.get(Location, data["id"]).name == "Zeta"


@pytest.mark.parametrize("payload", [
    {}, {"name": ""}, {"name": " \t "}, {"name": None},
    {"name": "Test", "latitude": 0}, {"name": "Test", "longitude": 0},
    {"name": "Test", "latitude": None, "longitude": 0},
    *[{"name": "Test", "latitude": lat, "longitude": lon} for lat, lon in
      [(91, 0), (-91, 0), (0, 181), (0, -181), ("NaN", 0),
       ("Infinity", 0), (0, "-Infinity"), (0, "NaN")]],
])
def test_invalid_creation(client, payload):
    assert client.post("/api/locations", json=payload).status_code == 422


@pytest.mark.parametrize("lat,lon", [(-90, -180), (90, 180), (None, None)])
def test_coordinate_boundaries(client, lat, lon):
    assert client.post("/api/locations", json=dict(name="Boundary", latitude=lat, longitude=lon)).status_code == 201


@pytest.mark.parametrize("value", ["invalid", "", "2"])
def test_invalid_filter(client, value):
    assert client.get("/api/locations", params={"has_coordinates": value}).status_code == 422


def test_database_duplicate_live_name_reserved(client, db_session):
    # Insert directly: conflict detection must rely on the database constraint.
    db_session.add(Location(name="Reserved", latitude=0, longitude=0))
    db_session.commit()
    assert client.post("/api/locations", json={"name": " Reserved "}).status_code == 409
    assert client.post("/api/locations", json={"name": "reserved"}).status_code == 201
    assert client.post("/api/locations", json={"name": "reserved"}).status_code == 409


def test_list_not_truncated(client, db_session):
    db_session.add_all(Location(name=f"Place {i:03}") for i in range(125))
    db_session.commit()
    rows = client.get("/api/locations").json()
    assert len(rows) == 125
    assert [row["name"] for row in rows] == sorted(row["name"] for row in rows)


@pytest.mark.parametrize("code,constraint", [("23505", "other_unique"), ("23514", "uq_locations_name")])
def test_unrelated_integrity_error_is_not_duplicate(code, constraint):
    original = Exception("synthetic constraint failure")
    original.sqlstate = code
    original.diag = SimpleNamespace(constraint_name=constraint)
    error = IntegrityError("insert", {}, original)
    db = Mock()
    db.commit.side_effect = error
    with pytest.raises(IntegrityError) as caught:
        create_location(db, LocationCreate(name="Test"))
    assert caught.value is error
    db.rollback.assert_called_once()


def test_detail_empty(client, db_session):
    location = Location(name="Empty", description="Synthetic description", latitude=0, longitude=0)
    db_session.add(location)
    db_session.commit()
    response = client.get(f"/api/locations/{location.id}")
    assert response.status_code == 200
    data = response.json()
    assert data == {**client.get("/api/locations").json()[0], "images": [], "documents": []}


def test_detail_populated(client, db_session):
    from app.models import Document, DocumentLocation

    location, other = Location(name="Target"), Location(name="Other")
    documents = [Document(reference=ref, ocr_pdf_key="private/output.pdf")
                 for ref in ["Z-last", "A-first", "Deleted", "Unlinked"]]
    documents[2].deleted_at = datetime.now(timezone.utc)
    db_session.add_all([location, other, *documents])
    db_session.flush()
    images = [LocationImage(location_id=location.id, position=position,
                            caption=caption, image_key="private/full.jpg",
                            thumbnail_key="private/thumb.jpg")
              for position, caption in [(9, "Synthetic photo"), (1, None)]]
    db_session.add_all(images)
    db_session.add(LocationImage(location_id=other.id, position=1,
                                 image_key="private/other.jpg", thumbnail_key="private/other-thumb.jpg"))
    db_session.add_all(DocumentLocation(location_id=location.id, document_id=doc.id)
                       for doc in documents[:3])
    db_session.add(DocumentLocation(location_id=other.id, document_id=documents[0].id))
    db_session.commit()
    response = client.get(f"/api/locations/{location.id}")
    assert response.status_code == 200
    data = response.json()
    assert data["documents"] == [{"id": doc.id, "reference": doc.reference}
                                 for doc in [documents[1], documents[0]]]
    assert data["images"] == [dict(
        id=image.id, position=image.position, caption=image.caption,
        image_url=f"/api/locations/{location.id}/images/{image.id}/file?variant=full",
        thumbnail_url=f"/api/locations/{location.id}/images/{image.id}/file?variant=thumbnail",
    ) for image in reversed(images)]
    assert "private/" not in response.text
    assert "_key" not in response.text and "deleted_at" not in response.text
    assert client.get(f"/api/locations/{location.id}").json() == data
    location.deleted_at = datetime.now(timezone.utc)
    db_session.commit()
    assert client.get(f"/api/locations/{location.id}").status_code == 404
    assert db_session.get(DocumentLocation, (documents[0].id, location.id)) is not None


def test_detail_missing(client):
    assert client.get("/api/locations/2147483647").status_code == 404


@pytest.mark.parametrize("location_id", ["0", "-1", "abc", "1.5"])
def test_detail_invalid_id(client, location_id):
    assert client.get(f"/api/locations/{location_id}").status_code == 422


def test_patch_preserves_omitted_fields_and_clears_optional_fields(client, db_session):
    original = client.post("/api/locations", json=dict(
        name="Original", kind="town", region="Coast", modern_name="Modern",
        description="Description", latitude=5, longitude=-1,
    )).json()
    url = f"/api/locations/{original['id']}"
    response = client.patch(url, json={"name": "  Renamed  ", "description": None})
    assert response.status_code == 200
    updated = response.json()
    assert updated["name"] == "Renamed"
    assert updated["description"] is None
    for field in ("id", "kind", "region", "modern_name", "latitude", "longitude", "created_at"):
        assert updated[field] == original[field]
    assert updated["updated_at"] > original["updated_at"]
    assert updated == client.get(url).json()
    assert "deleted_at" not in updated and "_key" not in response.text
    assert client.patch(url, json={}).json() == updated
    cleared = client.patch(url, json=dict(
        kind=None, region=None, modern_name=None, latitude=None, longitude=None,
    ))
    assert cleared.status_code == 200
    assert all(cleared.json()[field] is None for field in
               ("kind", "region", "modern_name", "latitude", "longitude"))
    assert client.get("/api/locations?has_coordinates=true").json() == []
    db_session.expire_all()
    assert db_session.get(Location, original["id"]).name == "Renamed"


@pytest.mark.parametrize("payload", [
    {"name": None}, {"name": ""}, {"name": " \t "},
    {"latitude": 0}, {"longitude": 0}, {"latitude": None}, {"longitude": None},
    {"latitude": 0, "longitude": None}, {"latitude": None, "longitude": 0},
    *[{"latitude": lat, "longitude": lon} for lat, lon in
      [(91, 0), (-91, 0), (0, 181), (0, -181), ("NaN", 0), (0, "Infinity")]],
    {"deleted_at": "2026-01-01T00:00:00Z"}, {"id": 500}, {"unknown": "value"},
])
def test_invalid_patch_does_not_change_location(client, payload):
    original = client.post("/api/locations", json={"name": "Unchanged"}).json()
    url = f"/api/locations/{original['id']}"
    before = client.get(url).json()
    assert client.patch(url, json=payload).status_code == 422
    assert client.get(url).json() == before


@pytest.mark.parametrize("latitude,longitude", [(-90, -180), (90, 180), (0, 0)])
def test_patch_coordinate_boundaries(client, latitude, longitude):
    location = client.post("/api/locations", json={"name": "Boundary"}).json()
    response = client.patch(f"/api/locations/{location['id']}", json={
        "latitude": latitude, "longitude": longitude,
    })
    assert response.status_code == 200
    assert response.json()["latitude"] == latitude
    assert response.json()["longitude"] == longitude


def test_patch_duplicate_name_rolls_back_all_changes(client, db_session):
    reserved = Location(name="Reserved")
    db_session.add(reserved)
    db_session.commit()
    original = client.post("/api/locations", json={"name": "Original", "region": "Coast"}).json()
    url = f"/api/locations/{original['id']}"
    before = client.get(url).json()
    response = client.patch(url, json={"name": " Reserved ", "region": "Changed"})
    assert response.status_code == 409
    assert client.get(url).json() == before
    assert client.patch(url, json={"name": "Original"}).status_code == 200


def test_delete_removes_place_and_dependents_and_releases_name(client, db_session, private_media_root):
    from app.models import Document, DocumentLocation

    location = Location(name="Disappear", latitude=0, longitude=0)
    survivor = Location(name="Remain")
    document = Document(reference="TEST/66")
    db_session.add_all([location, survivor, document])
    db_session.flush()
    photo = LocationImage(location_id=location.id, position=1,
                          image_key="full.jpg", thumbnail_key="thumb.jpg")
    db_session.add(photo)
    db_session.add_all(DocumentLocation(document_id=document.id, location_id=place.id)
                       for place in (location, survivor))
    db_session.commit()
    for filename in ("full.jpg", "thumb.jpg"):
        (private_media_root / filename).write_bytes(b"synthetic photo")
    url = f"/api/locations/{location.id}"
    document_url = f"/api/documents/{document.id}"
    assert len(client.get(document_url).json()["locations"]) == 2
    assert len(client.get("/api/filters").json()["locations"]) == 2
    assert client.get("/api/documents", params={"location_id": location.id}).json()["total"] == 1
    assert client.get("/api/documents", params={"q": "Disappear"}).json()["total"] == 1
    photo_id = photo.id
    response = client.delete(url)
    assert response.status_code == 204 and response.content == b""
    assert client.get(url).status_code == 404
    assert client.delete(url).status_code == 404
    assert client.patch(url, json={"name": "Revived"}).status_code == 404
    assert [row["id"] for row in client.get("/api/locations").json()] == [survivor.id]
    assert client.get("/api/locations?has_coordinates=true").json() == []
    assert client.get(document_url).json()["locations"] == [{"id": survivor.id, "name": "Remain"}]
    assert client.get("/api/filters").json()["locations"] == [{"id": survivor.id, "name": "Remain"}]
    listed = client.get("/api/documents").json()["items"]
    assert listed[0]["locations"] == ["Remain"]
    assert client.get("/api/documents", params={"location_id": location.id}).json()["total"] == 0
    assert client.get("/api/documents", params={"q": "Disappear"}).json()["total"] == 0
    assert client.get(f"{url}/images/{photo_id}/file").status_code == 404
    db_session.expire_all()
    assert db_session.get(Location, location.id) is None
    assert db_session.get(DocumentLocation, (document.id, location.id)) is None
    assert db_session.get(LocationImage, photo_id) is None
    assert db_session.get(Document, document.id) is not None
    for filename in ("full.jpg", "thumb.jpg"):
        assert not (private_media_root / filename).exists()
    recreated = client.post("/api/locations", json={"name": "Disappear"})
    assert recreated.status_code == 201
    assert recreated.json()["id"] != location.id
    new_place = client.get(f"/api/locations/{recreated.json()['id']}").json()
    assert new_place["images"] == [] and new_place["documents"] == []


@pytest.mark.parametrize("method", ["patch", "delete"])
@pytest.mark.parametrize("location_id,expected", [(2147483647, 404), (0, 422), (-1, 422), ("abc", 422)])
def test_location_writes_missing_or_invalid_id(client, method, location_id, expected):
    kwargs = {"json": {"name": "Test"}} if method == "patch" else {}
    assert client.request(method, f"/api/locations/{location_id}", **kwargs).status_code == expected
