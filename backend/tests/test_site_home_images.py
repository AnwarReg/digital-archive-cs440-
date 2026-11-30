"""Homepage pictures editors can replace: PUT/DELETE/GET /api/site/home/images/{slot}."""
import io

from PIL import Image

from app.auth import ArchiveUser, require_user
from app.main import app


def picture(size=(3200, 1600), kind="JPEG") -> io.BytesIO:
    buffer = io.BytesIO()
    Image.new("RGB", size, color=(40, 60, 70)).save(buffer, format=kind)
    buffer.seek(0)
    return buffer


def upload(client, slot="hero", image=None, name="coast.jpg", content_type="image/jpeg"):
    return client.put(f"/api/site/home/images/{slot}", files={"file": (name, image or picture(), content_type)})


def stored(root):
    return sorted(path.name for path in (root / "site" / "home").iterdir()) if (root / "site" / "home").exists() else []


def test_an_uploaded_picture_is_scaled_down_and_shown_to_readers(client, private_media_root):
    saved = upload(client)

    assert saved.status_code == 200
    address = saved.json()["images"]["hero"]
    assert address.startswith("/api/site/home/images/hero?v=")
    assert saved.json()["updated_by"] == "editor@example.test"
    assert client.get("/api/site/home").json()["images"] == {"hero": address}
    served = client.get(address)
    assert served.status_code == 200
    assert served.headers["content-type"] == "image/jpeg"
    with Image.open(io.BytesIO(served.content)) as image:
        assert max(image.size) <= 2560


def test_readers_see_pictures_without_signing_in(client, private_media_root):
    address = upload(client, "footer").json()["images"]["footer"]
    app.dependency_overrides.pop(require_user, None)
    try:
        assert client.get(address).status_code == 200
        assert client.put("/api/site/home/images/footer", files={"file": ("a.jpg", picture(), "image/jpeg")}).status_code == 401
        assert client.delete("/api/site/home/images/footer").status_code == 401
    finally:
        app.dependency_overrides[require_user] = lambda: ArchiveUser("user_test", "editor@example.test")


def test_a_new_picture_gets_a_new_address_and_the_old_file_is_removed(client, private_media_root):
    first = upload(client).json()["images"]["hero"]
    second = upload(client, image=picture(kind="PNG"), name="coast.png", content_type="image/png").json()["images"]["hero"]

    assert first != second
    assert len(stored(private_media_root)) == 1


def test_putting_the_original_back_forgets_the_upload(client, private_media_root):
    upload(client)

    restored = client.delete("/api/site/home/images/hero")

    assert restored.status_code == 200
    assert restored.json()["images"] == {}
    assert stored(private_media_root) == []
    assert client.get("/api/site/home/images/hero").status_code == 404


def test_pictures_do_not_touch_the_text(client, private_media_root):
    client.put("/api/site/home", json={"texts": {"site_title": "The Cape Coast papers"}})

    upload(client)

    assert client.get("/api/site/home").json()["texts"] == {"site_title": "The Cape Coast papers"}


def test_only_known_places_and_photographs_are_accepted(client, private_media_root):
    assert upload(client, "banner").status_code == 422
    assert upload(client, image=io.BytesIO(b"%PDF-1.4"), name="a.pdf", content_type="application/pdf").status_code == 415
    assert stored(private_media_root) == []


def test_the_site_name_and_tagline_can_be_changed_and_the_mark_is_short(client):
    saved = client.put("/api/site/home", json={"texts": {"site_tagline": "Read with care", "site_mark": "CC"}})
    assert saved.status_code == 200
    assert client.put("/api/site/home", json={"texts": {"site_mark": "ABCDE"}}).status_code == 422
