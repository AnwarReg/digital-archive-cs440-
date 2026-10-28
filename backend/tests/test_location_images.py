from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path

from PIL import Image
import pytest
from sqlalchemy import func, select

from app.models import Location, LocationImage, OcrJob
from app.services import location_images, media


@pytest.fixture
def location(db_session):
    location = Location(name="Synthetic fort")
    db_session.add(location)
    db_session.commit()
    return location


def photo(fmt="JPEG", size=(640, 480)):
    stream = BytesIO()
    Image.new("RGB", size, "blue").save(stream, format=fmt)
    return stream.getvalue()


def upload(client, location_id, position=1, raw=None, mime="image/jpeg", filename="photo.jpg"):
    return client.post(f"/api/locations/{location_id}/images",
                       files={"file": (filename, photo() if raw is None else raw, mime)},
                       data={"position": str(position), "caption": "Synthetic view"})


@pytest.mark.parametrize("fmt,mime", [("JPEG", "image/jpeg"), ("PNG", "image/png")])
def test_upload_delivery_and_location_views(client, db_session, location, fmt, mime, private_media_root):
    response = upload(client, location.id, 3, photo(fmt), mime, "../../unsafe.jpg")
    assert response.status_code == 201
    image = response.json()
    assert image["location_id"] == location.id and image["created_at"]
    assert image["caption"] == "Synthetic view" and image["position"] == 3
    assert "_key" not in response.text and "unsafe" not in response.text
    for key, size in [("image_url", (640, 480)), ("thumbnail_url", (300, 225))]:
        result = client.get(image[key])
        assert result.status_code == 200
        assert result.headers["content-type"] == "image/jpeg"
        assert result.headers["cache-control"] == "private, no-store"
        with Image.open(BytesIO(result.content)) as decoded:
            assert decoded.size == size
    first = upload(client, location.id, 1).json()
    detail = client.get(f"/api/locations/{location.id}").json()
    assert [row["position"] for row in detail["images"]] == [1, 3]
    assert detail["thumbnail"] == first["thumbnail_url"]
    assert client.get("/api/locations").json()[0]["thumbnail"] == first["thumbnail_url"]
    assert db_session.scalar(select(func.count()).select_from(OcrJob)) == 0
    assert len([p for p in private_media_root.rglob("*") if p.is_file()]) == 4


def test_duplicate_position_is_scoped_and_leaves_no_files(client, db_session, location, private_media_root):
    first = upload(client, location.id)
    before = {p for p in private_media_root.rglob("*") if p.is_file()}
    assert upload(client, location.id).status_code == 409
    assert {p for p in private_media_root.rglob("*") if p.is_file()} == before
    assert client.get(first.json()["image_url"]).status_code == 200
    other = Location(name="Other")
    db_session.add(other)
    db_session.commit()
    assert upload(client, other.id).status_code == 201


def test_camera_jpeg_saved_as_mpo_is_accepted(client, location):
    # Cameras often save JPEGs as MPO (main picture plus embedded preview).
    stream = BytesIO()
    Image.new("RGB", (640, 480), "blue").save(
        stream, format="MPO", save_all=True, append_images=[Image.new("RGB", (160, 120))])
    response = upload(client, location.id, raw=stream.getvalue(), filename="DSC_0375.JPG")
    assert response.status_code == 201, response.text


@pytest.mark.parametrize("raw,mime,status", [
    (b"broken", "image/jpeg", 422), (b"broken", "image/png", 422),
    (photo("PNG"), "image/jpeg", 415), (photo(), "image/png", 415),
    (photo("GIF"), "image/jpeg", 415), (photo(), "application/octet-stream", 415),
    (photo(), "image/webp", 415),
], ids=["corrupt-jpeg", "corrupt-png", "png-as-jpeg", "jpeg-as-png", "gif", "binary-mime", "webp-mime"])
def test_invalid_images(client, location, private_media_root, raw, mime, status):
    assert upload(client, location.id, raw=raw, mime=mime).status_code == status
    assert not list(private_media_root.rglob("*.jpg"))


@pytest.mark.parametrize("limit,value", [("MAX_UPLOAD_BYTES", 100), ("MAX_PIXELS", 100), ("MAX_DIMENSION", 100)])
def test_limits(client, location, monkeypatch, limit, value):
    monkeypatch.setattr(media, limit, value)
    assert upload(client, location.id).status_code == 413


@pytest.mark.parametrize("position", [0, -1, "bad", "1.5"])
def test_bad_position(client, location, position):
    assert upload(client, location.id, position).status_code == 422


def test_missing_fields(client, location):
    url = f"/api/locations/{location.id}/images"
    assert client.post(url, files={"file": ("x.jpg", photo(), "image/jpeg")}).status_code == 422
    assert client.post(url, data={"position": "1"}).status_code == 422


def test_missing_deleted_wrong_parent_and_variant(client, db_session, location):
    assert upload(client, 2147483647).status_code == 404
    image = upload(client, location.id).json()
    other = Location(name="Other")
    db_session.add(other)
    db_session.commit()
    assert client.get(f"/api/locations/{other.id}/images/{image['id']}/file").status_code == 404
    assert client.get(f"/api/locations/{location.id}/images/2147483647/file").status_code == 404
    assert client.get(image["image_url"].replace("full", "original")).status_code == 422
    location.deleted_at = datetime.now(timezone.utc)
    db_session.commit()
    assert upload(client, location.id).status_code == 404
    assert client.get(image["image_url"]).status_code == 404


def test_missing_file_and_escaping_key(client, db_session, location):
    image = upload(client, location.id).json()
    record = db_session.get(LocationImage, image["id"])
    media.derivative_path(record.image_key).unlink()
    assert client.get(image["image_url"]).status_code == 404
    record.image_key = "../../outside.jpg"
    db_session.commit()
    assert client.get(image["image_url"]).status_code == 404


@pytest.mark.parametrize("failure", ["save", "rename", "flush", "commit"])
def test_failure_compensation(db_session, location, private_media_root, monkeypatch, failure):
    location_id = location.id
    def fail(*args, **kwargs):
        raise OSError("synthetic failure")
    with monkeypatch.context() as patch:
        if failure == "save":
            original = media.save_derivatives
            def partial(*args):
                original(*args)
                fail()
            patch.setattr(media, "save_derivatives", partial)
        elif failure == "rename":
            patch.setattr(Path, "rename", fail)
        else:
            patch.setattr(db_session, failure, fail)
        with pytest.raises(OSError, match="synthetic failure"):
            location_images.upload_image(db_session, location_id, BytesIO(photo()), "image/jpeg", 1, None)
    assert db_session.scalar(select(func.count()).select_from(LocationImage)) == 0
    assert not [p for p in private_media_root.rglob("*") if p.is_file() or p.name.startswith(".upload-")]


def test_orientation_and_metadata_are_normalized():
    stream = BytesIO()
    image = Image.new("RGB", (60, 40), "red")
    exif = image.getexif()
    exif[274] = 6
    image.save(stream, format="JPEG", exif=exif)
    stream.seek(0)
    decoded = media.decode_photo(stream, "image/jpeg")
    assert decoded.size == (40, 60)
    assert not decoded.getexif().get(274)


def test_unconfigured_storage(client, location, monkeypatch):
    from app.config import settings
    monkeypatch.setattr(settings, "storage_path", "")
    assert upload(client, location.id).status_code == 503
