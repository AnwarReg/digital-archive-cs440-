"""Corrected transcripts keep each line's place on the scan."""
import io

import pytest
from PIL import Image

from app.models import Document, DocumentImage
from app.services.transcript_lines import align


@pytest.fixture
def document(db_session):
    doc = Document(reference="T 70/98")
    db_session.add(doc)
    db_session.commit()
    return doc


@pytest.fixture
def fake_image():
    buf = io.BytesIO()
    Image.new("RGB", (400, 200), color=(240, 230, 210)).save(buf, format="JPEG")
    buf.seek(0)
    return buf

BOXES = {"one": [0, 0, 100, 10], "two": [0, 20, 100, 30], "three": [0, 40, 100, 50]}


def recognized(*texts):
    return [{"text": text, "bbox": BOXES[text], "outline": None} for text in texts]


def boxes(lines):
    return [(line["text"], line["bbox"]) for line in lines]


def test_unchanged_and_edited_lines_keep_their_place():
    lines = align(recognized("one", "two", "three"), "one\nTWO, corrected\nthree")
    assert boxes(lines) == [("one", BOXES["one"]), ("TWO, corrected", BOXES["two"]), ("three", BOXES["three"])]


def test_a_removed_line_takes_its_place_with_it():
    lines = align(recognized("one", "two", "three"), "one\nthree")
    assert boxes(lines) == [("one", BOXES["one"]), ("three", BOXES["three"])]


def test_an_added_line_has_no_place_and_the_others_keep_theirs():
    lines = align(recognized("one", "two", "three"), "one\nmissed by OCR\ntwo\nthree")
    assert boxes(lines) == [("one", BOXES["one"]), ("missed by OCR", None), ("two", BOXES["two"]), ("three", BOXES["three"])]


def test_every_line_edited_still_lines_up_in_order():
    lines = align(recognized("one", "two", "three"), "One.\nTwo.\nThree.")
    assert [line["bbox"] for line in lines] == [BOXES["one"], BOXES["two"], BOXES["three"]]


def test_blank_lines_are_ignored():
    lines = align(recognized("one", "two"), "one\n\n  \ntwo\n")
    assert boxes(lines) == [("one", BOXES["one"]), ("two", BOXES["two"])]


def test_text_typed_for_a_page_without_ocr_has_no_places():
    assert boxes(align([], "first\nsecond")) == [("first", None), ("second", None)]


def _page(client, db_session, document, fake_image):
    page = client.post(f"/api/documents/{document.id}/images",
                       files={"file": ("page.jpg", fake_image, "image/jpeg")}, data={"position": "1"}).json()
    image = db_session.get(DocumentImage, page["id"])
    image.ocr_text = "Received salt\nsix barrels\nof flour"
    image.ocr_lines = [
        {"bbox": [10, 20, 300, 60], "outline": [[10, 20], [300, 20], [300, 60], [10, 60]],
         "words": [{"text": "Received", "space_before": False}, {"text": "salt", "space_before": True}]},
        {"bbox": [10, 70, 300, 110], "words": [{"text": "six", "space_before": False}, {"text": "barrels", "space_before": True}]},
        {"bbox": [10, 120, 300, 160], "words": [{"text": "of", "space_before": False}, {"text": "flour", "space_before": True}]},
    ]
    db_session.commit()
    return image, f"/api/documents/{document.id}/images/{image.id}/transcript"


def test_saved_correction_keeps_line_positions_for_the_reader(client, db_session, document, fake_image):
    image, path = _page(client, db_session, document, fake_image)
    saved = client.put(path, json={"ocr_text": "Received salt\nsix barrels of beef\nadded line", "expected_text": image.ocr_text})
    assert saved.status_code == 200, saved.text
    lines = saved.json()["text_lines"]
    assert [(line["text"], line["bbox"]) for line in lines] == [
        ("Received salt", [10, 20, 300, 60]),
        ("six barrels of beef", [10, 70, 300, 110]),
        ("added line", [10, 120, 300, 160]),  # edited in place of "of flour"
    ]
    assert lines[0]["outline"] == [[10, 20], [300, 20], [300, 60], [10, 60]]
    db_session.expire_all()
    assert db_session.get(DocumentImage, image.id).ocr_lines == []  # the PDF still waits for a new recognition


def test_a_second_correction_builds_on_the_first(client, db_session, document, fake_image):
    image, path = _page(client, db_session, document, fake_image)
    first = client.put(path, json={"ocr_text": "Received salt\nof flour", "expected_text": image.ocr_text}).json()
    second = client.put(path, json={"ocr_text": "Received salt\nnew line\nof flour.", "expected_text": first["ocr_text"]})
    assert [(line["text"], line["bbox"]) for line in second.json()["text_lines"]] == [
        ("Received salt", [10, 20, 300, 60]), ("new line", None), ("of flour.", [10, 120, 300, 160])]


def test_changing_the_ocr_region_forgets_corrected_positions(client, db_session, document, fake_image):
    image, path = _page(client, db_session, document, fake_image)
    client.put(path, json={"ocr_text": "Received salt", "expected_text": image.ocr_text})
    changed = client.put(f"/api/documents/{document.id}/images/{image.id}/ocr-region", json={"crop": [0.1, 0, 0.9, 1], "split_x": None})
    assert changed.status_code == 200, changed.text
    assert changed.json()["text_lines"] == []
    db_session.expire_all()
    assert db_session.get(DocumentImage, image.id).ocr_corrected_lines is None
