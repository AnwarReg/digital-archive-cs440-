import io

from PIL import Image
from sqlalchemy import select

from app.models import Document, DocumentImage, OcrJob


def _upload(client, document_id):
    # Two colors make a real split distinguishable from duplicated page images.
    source = Image.new("RGB", (100, 60), "red")
    source.paste("blue", (50, 0, 100, 60))
    raw = io.BytesIO()
    source.save(raw, format="PNG")
    raw.seek(0)
    response = client.post(
        f"/api/documents/{document_id}/images",
        files={"file": ("spread.png", raw, "image/png")},
        data={"position": "1"},
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_split_creates_two_active_pages_and_undo_restores_source(client, db_session, private_media_root):
    document = Document(reference="SPLIT-1")
    db_session.add(document)
    db_session.commit()
    original = _upload(client, document.id)
    original_row = db_session.get(DocumentImage, original["id"])
    source_key = original_row.original_key
    original_row.ocr_text = "Old combined transcription"
    old_pdf = private_media_root / "ocr" / str(document.id) / "searchable-old.pdf"
    old_pdf.parent.mkdir(parents=True)
    old_pdf.write_bytes(b"%PDF-1.4 old")
    document.ocr_pdf_key = f"ocr/{document.id}/{old_pdf.name}"
    db_session.commit()

    response = client.post(f"/api/documents/{document.id}/images/{original['id']}/split", json={"fraction": 0.5})
    assert response.status_code == 200, response.text
    halves = response.json()
    assert [page["position"] for page in halves] == [1, 2]
    assert [page["split_side"] for page in halves] == ["left", "right"]
    assert len({page["split_id"] for page in halves}) == 1
    assert client.get(f"/api/documents/{document.id}/images").json() == halves
    assert all(page["ocr_text"] is None for page in halves)
    assert not old_pdf.exists()
    db_session.refresh(document)
    assert document.ocr_pdf_key is None
    assert private_media_root.joinpath(source_key).is_file()
    for page, color in zip(halves, ("red", "blue")):
        row = db_session.get(DocumentImage, page["id"])
        with Image.open(private_media_root / row.image_key) as image:
            assert image.size == (50, 60)
            pixel = image.getpixel((25, 30))
            assert (pixel[0] > pixel[2]) == (color == "red")
    assert len(db_session.scalars(select(OcrJob).where(OcrJob.document_id == document.id)).all()) == 0

    response = client.post(f"/api/documents/{document.id}/images/{halves[0]['id']}/undo-split")
    assert response.status_code == 200, response.text
    restored = response.json()
    assert restored["filename"] == "spread"
    assert restored["split_id"] is None
    with Image.open(private_media_root / db_session.get(DocumentImage, restored["id"]).image_key) as image:
        assert image.size == (100, 60)
    assert private_media_root.joinpath(source_key).is_file()
    assert len(client.get(f"/api/documents/{document.id}/images").json()) == 1
    # OCR starts only after the editor confirms the final page arrangement.
    assert not db_session.scalars(select(OcrJob).where(OcrJob.document_id == document.id)).all()
    queued = client.post(f"/api/documents/{document.id}/complete-upload")
    assert queued.status_code == 201
    assert queued.json()["status"] == "pending"


def test_crop_and_undo_keep_uploaded_original(client, db_session, private_media_root):
    document = Document(reference="CROP-1")
    db_session.add(document)
    db_session.commit()
    original = _upload(client, document.id)
    image = db_session.get(DocumentImage, original["id"])
    source_key = image.original_key
    image.ocr_text = "Corrected text for the unedited scan"
    image.ocr_corrected = True
    image.ocr_region = {"crop": [0, 0, 1, 1], "split_x": None}
    db_session.commit()

    response = client.post(f"/api/documents/{document.id}/images/{original['id']}/crop",
                           json={"left": 0, "top": 0, "right": 0.5, "bottom": 1})
    assert response.status_code == 200, response.text
    cropped = response.json()
    assert cropped["crop_box"] == [0, 0, 50, 60]
    assert cropped["ocr_text"] is None
    assert cropped["ocr_corrected"] is False
    assert cropped["ocr_region"] is None
    with Image.open(private_media_root / db_session.get(DocumentImage, original["id"]).image_key) as image:
        assert image.size == (50, 60)

    response = client.post(f"/api/documents/{document.id}/images/{original['id']}/undo-crop")
    assert response.status_code == 200, response.text
    assert response.json()["crop_box"] is None
    assert private_media_root.joinpath(source_key).is_file()


def test_rotation_changes_saved_pixels_and_preserves_crop_split_undo(client, db_session, private_media_root):
    document = Document(reference="ROTATE-1")
    db_session.add(document)
    db_session.commit()
    page = _upload(client, document.id)
    row = db_session.get(DocumentImage, page["id"])
    source_key = row.original_key
    row.ocr_text = "Text for the previous orientation"
    row.ocr_corrected = True
    old_pdf = private_media_root / "ocr" / str(document.id) / "searchable-old.pdf"
    old_pdf.parent.mkdir(parents=True)
    old_pdf.write_bytes(b"%PDF-1.4 old")
    document.ocr_pdf_key = f"ocr/{document.id}/{old_pdf.name}"
    db_session.commit()
    route = f"/api/documents/{document.id}/images/{page['id']}"

    turned_response = client.post(f"{route}/rotate", json={"degrees": 90})
    assert turned_response.status_code == 200, turned_response.text
    turned = turned_response.json()
    assert turned["rotation"] == 90
    assert turned["image_version"] != page["image_version"]
    assert "image_key" not in turned
    assert turned["thumbnail_url"].endswith(f"&v={turned['image_version']}")
    listing = client.get("/api/documents").json()["items"]
    assert next(item for item in listing if item["id"] == document.id)["thumbnail_url"] == turned["thumbnail_url"]
    assert not old_pdf.exists()
    assert client.get(f"/api/documents/{document.id}").json()["has_searchable_pdf"] is False
    assert turned["ocr_text"] is None
    assert turned["ocr_corrected"] is False
    with Image.open(private_media_root / db_session.get(DocumentImage, page["id"]).image_key) as image:
        assert image.size == (60, 100)
        assert image.getpixel((30, 20))[0] > image.getpixel((30, 20))[2]
        assert image.getpixel((30, 80))[2] > image.getpixel((30, 80))[0]

    cropped = client.post(f"{route}/crop", json={"left": 0, "top": 0, "right": 1, "bottom": 0.5})
    assert cropped.status_code == 200, cropped.text
    assert cropped.json()["crop_box"] == [0, 0, 60, 50]
    assert client.post(f"{route}/undo-crop").json()["rotation"] == 90
    halves_response = client.post(f"{route}/split", json={"fraction": 0.5})
    assert halves_response.status_code == 200, halves_response.text
    halves = halves_response.json()
    assert [half["rotation"] for half in halves] == [90, 90]
    for half in halves:
        with Image.open(private_media_root / db_session.get(DocumentImage, half["id"]).image_key) as image:
            assert image.size == (30, 100)

    left_id = halves[0]["id"]
    assert client.post(f"/api/documents/{document.id}/images/{left_id}/rotate", json={"degrees": -90}).json()["rotation"] == 0
    restored = client.post(f"/api/documents/{document.id}/images/{left_id}/undo-split")
    assert restored.status_code == 200, restored.text
    assert restored.json()["rotation"] == 90
    with Image.open(private_media_root / db_session.get(DocumentImage, restored.json()["id"]).image_key) as image:
        assert image.size == (60, 100)
    assert private_media_root.joinpath(source_key).is_file()


def test_rotation_rejects_unsupported_angles(client, db_session):
    document = Document(reference="ROTATE-INVALID")
    db_session.add(document)
    db_session.commit()
    page = _upload(client, document.id)
    response = client.post(f"/api/documents/{document.id}/images/{page['id']}/rotate", json={"degrees": 181})
    assert response.status_code == 422


def test_fine_rotation_is_saved_before_crop_and_split(client, db_session, private_media_root):
    document = Document(reference="ROTATE-FINE")
    db_session.add(document)
    db_session.commit()
    page = _upload(client, document.id)
    route = f"/api/documents/{document.id}/images/{page['id']}"
    original_key = db_session.get(DocumentImage, page["id"]).original_key

    turned = client.post(f"{route}/rotate", json={"degrees": 7})
    assert turned.status_code == 200, turned.text
    assert turned.json()["rotation"] == 7
    with Image.open(private_media_root / db_session.get(DocumentImage, page["id"]).image_key) as image:
        assert image.width > 100 and image.height > 60
    assert (private_media_root / original_key).exists()

    cropped = client.post(f"{route}/crop", json={"left": 0.1, "top": 0.1, "right": 0.9, "bottom": 0.9})
    assert cropped.status_code == 200, cropped.text
    assert client.post(f"{route}/rotate", json={"degrees": 5}).status_code == 409
    halves = client.post(f"{route}/split", json={"fraction": 0.5})
    assert halves.status_code == 200, halves.text
    assert [half["rotation"] for half in halves.json()] == [7, 7]
    restored = client.post(f"/api/documents/{document.id}/images/{halves.json()[0]['id']}/undo-split")
    assert restored.status_code == 200, restored.text
    assert restored.json()["rotation"] == 7


def test_rotate_after_crop_keeps_undo_crop_in_the_new_orientation(client, db_session, private_media_root):
    document = Document(reference="ROTATE-CROP")
    db_session.add(document)
    db_session.commit()
    page = _upload(client, document.id)
    route = f"/api/documents/{document.id}/images/{page['id']}"
    assert client.post(f"{route}/crop", json={"left": 0, "top": 0, "right": 0.5, "bottom": 1}).status_code == 200

    rotated = client.post(f"{route}/rotate", json={"degrees": 90})
    assert rotated.status_code == 200, rotated.text
    assert rotated.json()["crop_box"] == [0, 0, 60, 50]
    with Image.open(private_media_root / db_session.get(DocumentImage, page["id"]).image_key) as image:
        assert image.size == (60, 50)

    restored = client.post(f"{route}/undo-crop")
    assert restored.status_code == 200, restored.text
    assert restored.json()["rotation"] == 90
    with Image.open(private_media_root / db_session.get(DocumentImage, page["id"]).image_key) as image:
        assert image.size == (60, 100)


def test_deleting_one_split_half_keeps_shared_source(client, db_session, private_media_root):
    document = Document(reference="SPLIT-DELETE")
    db_session.add(document)
    db_session.commit()
    original = _upload(client, document.id)
    source_key = db_session.get(DocumentImage, original["id"]).original_key
    halves = client.post(f"/api/documents/{document.id}/images/{original['id']}/split", json={"fraction": 0.5}).json()
    assert client.delete(f"/api/documents/{document.id}/images/{halves[0]['id']}").status_code == 204
    assert private_media_root.joinpath(source_key).is_file()
    assert client.post(f"/api/documents/{document.id}/images/{halves[1]['id']}/undo-split").status_code == 409
