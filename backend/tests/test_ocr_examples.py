"""Optional OCR notes and handwriting example, set once when a document is created."""
import io

import pytest
from PIL import Image

from app.models import Document


def jpeg(size=(3000, 1500)) -> io.BytesIO:
    buffer = io.BytesIO()
    Image.new("RGB", size, color=(236, 228, 210)).save(buffer, format="JPEG")
    buffer.seek(0)
    return buffer


@pytest.fixture
def document(db_session):
    doc = Document(reference="T 99/7")
    db_session.add(doc)
    db_session.commit()
    return doc


def add_example(client, document_id, *, text="Gentlemen\nI wrote you on the 12th", image=None, name="half-page.jpg", kind="image/jpeg"):
    return client.post(f"/api/documents/{document_id}/ocr-example",
                       files={"file": (name, image or jpeg(), kind)}, data={"text": text})


def test_notes_are_saved_when_the_document_is_created(client):
    response = client.post("/api/documents", json={"reference": "T 99/8", "ocr_notes": "  Names: Melvil, Annamaboe  "})

    assert response.status_code == 201
    assert response.json()["ocr_notes"] == "Names: Melvil, Annamaboe"
    assert response.json()["has_ocr_example"] is False


def test_blank_notes_are_not_stored(client):
    response = client.post("/api/documents", json={"reference": "T 99/9", "ocr_notes": "   "})

    assert response.json()["ocr_notes"] is None


def test_notes_have_a_length_limit(client):
    assert client.post("/api/documents", json={"reference": "T 99/10", "ocr_notes": "x" * 4001}).status_code == 422


def test_example_is_stored_privately_and_reported_without_its_key(client, db_session, document, private_media_root):
    response = add_example(client, document.id)

    assert response.status_code == 201
    body = response.json()
    assert body["has_ocr_example"] is True
    assert "ocr_example_key" not in body and "ocr_example_text" not in body
    db_session.refresh(document)
    assert document.ocr_example_text == "Gentlemen\nI wrote you on the 12th"
    stored = private_media_root / document.ocr_example_key
    with Image.open(stored) as image:
        # Large photos are scaled down: the example is sent with every page.
        assert max(image.size) <= 2400
        assert image.format == "JPEG"


def test_example_can_only_be_added_once(client, db_session, document, private_media_root):
    assert add_example(client, document.id).status_code == 201
    first = db_session.get(Document, document.id).ocr_example_key

    response = add_example(client, document.id, text="Something else")

    assert response.status_code == 409
    db_session.refresh(document)
    assert document.ocr_example_key == first
    assert len(list((private_media_root / "documents" / str(document.id) / "ocr-example").iterdir())) == 1


def test_example_needs_its_transcription(client, document):
    assert add_example(client, document.id, text="   ").status_code == 422


def test_example_rejects_other_file_types(client, document, private_media_root):
    response = add_example(client, document.id, image=io.BytesIO(b"%PDF-1.4"), name="page.pdf", kind="application/pdf")

    assert response.status_code == 415
    assert not (private_media_root / "documents" / str(document.id) / "ocr-example").exists()


def test_example_for_missing_document_returns_404(client):
    assert add_example(client, 999_999).status_code == 404
