import io

import pytest
from app.models import Document


@pytest.fixture
def document(db_session):
    doc = Document(reference="T 70/99")
    db_session.add(doc)
    db_session.commit()
    return doc


@pytest.fixture
def fake_image():
    """Minimal valid JPEG bytes."""
    from PIL import Image
    buf = io.BytesIO()
    Image.new("RGB", (100, 100), color=(255, 0, 0)).save(buf, format="JPEG")
    buf.seek(0)
    return buf


def test_upload_returns_201(client, document, fake_image):
    res = client.post(
        f"/api/documents/{document.id}/images",
        files={"file": ("DSC_0161.jpg", fake_image, "image/jpeg")},
        data={"position": "1"},
    )
    assert res.status_code == 201
    body = res.json()
    assert body["document_id"] == document.id
    assert body["position"] == 1
    assert body["filename"] == "DSC_0161"
    assert body["ocr_text"] is None
    assert "thumbnail_url" in body


def test_upload_with_page_label(client, document, fake_image):
    res = client.post(
        f"/api/documents/{document.id}/images",
        files={"file": ("DSC_0162.jpg", fake_image, "image/jpeg")},
        data={"position": "1", "page_label": "6-7"},
    )
    assert res.status_code == 201
    assert res.json()["page_label"] == "6-7"


def test_duplicate_position_returns_409(client, document, fake_image):
    client.post(
        f"/api/documents/{document.id}/images",
        files={"file": ("DSC_0161.jpg", fake_image, "image/jpeg")},
        data={"position": "1"},
    )
    fake_image.seek(0)
    res = client.post(
        f"/api/documents/{document.id}/images",
        files={"file": ("DSC_0162.jpg", fake_image, "image/jpeg")},
        data={"position": "1"},
    )
    assert res.status_code == 409
    assert "position" in res.json()["detail"].lower()


def test_duplicate_filename_returns_409(client, document, fake_image):
    client.post(
        f"/api/documents/{document.id}/images",
        files={"file": ("DSC_0161.jpg", fake_image, "image/jpeg")},
        data={"position": "1"},
    )
    fake_image.seek(0)
    res = client.post(
        f"/api/documents/{document.id}/images",
        files={"file": ("DSC_0161.jpg", fake_image, "image/jpeg")},
        data={"position": "2"},
    )
    assert res.status_code == 409
    assert "filename" in res.json()["detail"].lower()


def test_upload_missing_document_returns_404(client, fake_image):
    res = client.post(
        "/api/documents/99999/images",
        files={"file": ("DSC_0161.jpg", fake_image, "image/jpeg")},
        data={"position": "1"},
    )
    assert res.status_code == 404


def test_list_images_returns_ordered(client, document, fake_image):
    for pos in [3, 1, 2]:
        fake_image.seek(0)
        client.post(
            f"/api/documents/{document.id}/images",
            files={"file": (f"page{pos}.jpg", fake_image, "image/jpeg")},
            data={"position": str(pos)},
        )

    res = client.get(f"/api/documents/{document.id}/images")
    assert res.status_code == 200
    positions = [img["position"] for img in res.json()]
    assert positions == [1, 2, 3]


def test_list_images_missing_document_returns_404(client):
    res = client.get("/api/documents/99999/images")
    assert res.status_code == 404


def test_shared_derivative_delivery(client, document, fake_image):
    from PIL import Image
    response = client.post(
        f"/api/documents/{document.id}/images",
        files={"file": ("synthetic.jpg", fake_image, "image/jpeg")},
        data={"position": "1"},
    )
    assert response.status_code == 201
    image_id = response.json()["id"]
    for variant in ("full", "thumbnail"):
        response = client.get(f"/api/documents/{document.id}/images/{image_id}/file?variant={variant}")
        assert response.status_code == 200
        assert response.headers["content-type"] == "image/jpeg"
        with Image.open(io.BytesIO(response.content)) as decoded:
            assert decoded.size == (100, 100)
