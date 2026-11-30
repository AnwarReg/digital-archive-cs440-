"""The library of handwriting examples for OCR, and the notes and example chosen for a document."""
import io

import pytest
from PIL import Image

from app.models import Document, DocumentImage, OcrExample


def jpeg(size=(3000, 1500)) -> io.BytesIO:
    buffer = io.BytesIO()
    Image.new("RGB", size, color=(236, 228, 210)).save(buffer, format="JPEG")
    buffer.seek(0)
    return buffer


def upload_example(client, *, text="Gentlemen\nI wrote you on the 12th", name="Melvil's hand", image=None,
                   filename="half-page.jpg", kind="image/jpeg"):
    return client.post("/api/ocr-examples", files={"file": (filename, image or jpeg(), kind)},
                       data={"text": text, "name": name})


@pytest.fixture
def page(client, db_session):
    document = Document(reference="T 70/30")
    db_session.add(document)
    db_session.commit()
    uploaded = client.post(f"/api/documents/{document.id}/images", files={"file": ("DSC_0164.jpg", jpeg((900, 1200)), "image/jpeg")},
                           data={"position": "1"}).json()
    image = db_session.get(DocumentImage, uploaded["id"])
    image.ocr_text = "Geo: Cockburne Esq.\nSir Sometime ago a boat"
    db_session.commit()
    return image


# --- the library -----------------------------------------------------------------------

def test_an_uploaded_example_is_stored_privately_and_scaled(client, db_session, private_media_root):
    response = upload_example(client)

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["name"] == "Melvil's hand" and body["text"] == "Gentlemen\nI wrote you on the 12th"
    assert "image_key" not in body
    stored = private_media_root / db_session.get(OcrExample, body["id"]).image_key
    with Image.open(stored) as image:
        # The example is sent with every page that uses it.
        assert max(image.size) <= 2400 and image.format == "JPEG"
    assert client.get(f"/api/ocr-examples/{body['id']}/image").status_code == 200


def test_an_example_needs_its_text_and_an_image(client, private_media_root):
    assert upload_example(client, text="   ").status_code == 422
    assert upload_example(client, image=io.BytesIO(b"%PDF-1.4"), filename="page.pdf", kind="application/pdf").status_code == 415
    assert not (private_media_root / "ocr-examples").exists() or not any((private_media_root / "ocr-examples").iterdir())


def test_a_verified_page_joins_the_library_once_and_keeps_its_text_in_step(client, db_session, page, private_media_root):
    added = client.post("/api/ocr-examples/from-page", json={"document_id": page.document_id, "image_id": page.id})

    assert added.status_code == 200, added.text
    example = added.json()
    assert example["name"] == "T 70/30 · DSC_0164"
    assert example["text"] == "Geo: Cockburne Esq.\nSir Sometime ago a boat"
    assert example["source_reference"] == "T 70/30"
    # The image is a copy: editing or deleting the page later does not change the example.
    copy = private_media_root / db_session.get(OcrExample, example["id"]).image_key
    assert copy.is_file() and copy != private_media_root / page.image_key

    page.ocr_text = "Geo: Cockburne Esq.\nSir, sometime ago a boat"
    db_session.commit()
    again = client.post("/api/ocr-examples/from-page", json={"document_id": page.document_id, "image_id": page.id}).json()
    assert again["id"] == example["id"], "verifying the same page again updates it"
    assert again["text"] == "Geo: Cockburne Esq.\nSir, sometime ago a boat"
    assert [item["id"] for item in client.get("/api/ocr-examples", params={"source_image_id": page.id}).json()] == [example["id"]]


def test_a_page_without_text_cannot_be_verified(client, db_session, page):
    page.ocr_text = None
    db_session.commit()
    assert client.post("/api/ocr-examples/from-page", json={"document_id": page.document_id, "image_id": page.id}).status_code == 422


def test_editors_can_rename_and_correct_an_example(client):
    example = upload_example(client).json()

    updated = client.patch(f"/api/ocr-examples/{example['id']}", json={"name": "T 70/30 · Melvil", "text": "Gentlemen\nI wrote you"})

    assert updated.status_code == 200
    assert updated.json()["name"] == "T 70/30 · Melvil" and updated.json()["text"] == "Gentlemen\nI wrote you"
    assert client.patch(f"/api/ocr-examples/{example['id']}", json={"text": ""}).status_code == 422


def test_removing_an_example_unlinks_its_documents_and_deletes_the_image(client, db_session, private_media_root):
    example = upload_example(client).json()
    document = client.post("/api/documents", json={"reference": "T 70/31", "ocr_example_id": example["id"]}).json()
    stored = private_media_root / db_session.get(OcrExample, example["id"]).image_key
    assert client.get("/api/ocr-examples").json()[0]["document_count"] == 1

    assert client.delete(f"/api/ocr-examples/{example['id']}").status_code == 204

    assert not stored.exists()
    # The document goes back to the shared example pages.
    assert client.get(f"/api/documents/{document['id']}").json()["ocr_example_id"] is None
    assert client.get(f"/api/ocr-examples/{example['id']}/image").status_code == 404


# --- documents ----------------------------------------------------------------------------

def test_notes_and_a_chosen_example_are_saved_with_a_new_document(client):
    example = upload_example(client).json()

    response = client.post("/api/documents", json={"reference": "T 99/8", "ocr_notes": "  Names: Melvil  ",
                                                   "ocr_example_id": example["id"]})

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["ocr_notes"] == "Names: Melvil"
    assert body["ocr_example_id"] == example["id"] and body["has_ocr_example"] is True


def test_blank_notes_are_not_stored_and_notes_have_a_limit(client):
    assert client.post("/api/documents", json={"reference": "T 99/9", "ocr_notes": "   "}).json()["ocr_notes"] is None
    assert client.post("/api/documents", json={"reference": "T 99/10", "ocr_notes": "x" * 4001}).status_code == 422


def test_a_missing_example_is_refused_without_creating_the_document(client):
    response = client.post("/api/documents", json={"reference": "T 99/11", "ocr_example_id": 999_999})

    assert response.status_code == 422
    assert client.get("/api/documents", params={"q": "T 99/11"}).json()["total"] == 0
