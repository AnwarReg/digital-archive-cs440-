import io
from types import SimpleNamespace

import pytest
from PIL import Image
from sqlalchemy import event
from app.models import Document, DocumentImage, OcrJob
from app.services import document_images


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


def test_upload_returns_201(client, db_session, document, fake_image):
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
    # The Linux worker reads these keys, including after a Windows local upload.
    image = db_session.get(DocumentImage, body["id"])
    assert image.image_key.startswith(f"documents/{document.id}/images/DSC_0161-")
    assert image.image_key.endswith(".jpg")


def test_editor_reviews_crop_before_queuing_ocr(client, db_session, document, fake_image):
    uploaded = client.post(
        f"/api/documents/{document.id}/images",
        files={"file": ("spread.jpg", fake_image, "image/jpeg")},
        data={"position": "1"},
    )
    assert uploaded.status_code == 201
    image_id = uploaded.json()["id"]
    assert db_session.query(OcrJob).filter_by(document_id=document.id).count() == 0

    selection = {"crop": [0.05, 0.1, 0.95, 0.9], "split_x": 0.5}
    saved = client.put(f"/api/documents/{document.id}/images/{image_id}/ocr-region", json=selection)
    assert saved.status_code == 200, saved.text
    assert saved.json()["ocr_region"] == selection
    assert db_session.query(OcrJob).filter_by(document_id=document.id).count() == 0

    queued = client.post(f"/api/documents/{document.id}/complete-upload")
    assert queued.status_code == 201
    assert queued.json()["status"] == "pending"
    refused = client.put(f"/api/documents/{document.id}/images/{image_id}/ocr-region", json={"crop": [0, 0, 1, 1]})
    assert refused.status_code == 409


def test_new_ocr_region_clears_correction_for_the_changed_image(client, db_session, document, fake_image):
    page = client.post(
        f"/api/documents/{document.id}/images",
        files={"file": ("page.jpg", fake_image, "image/jpeg")}, data={"position": "1"},
    ).json()
    path = f"/api/documents/{document.id}/images/{page['id']}"
    corrected = client.put(f"{path}/transcript", json={"ocr_text": "Corrected", "expected_text": None})
    assert corrected.status_code == 200
    assert corrected.json()["ocr_corrected"] is True

    # A different OCR region makes the old correction refer to the wrong pixels.
    changed = client.put(f"{path}/ocr-region", json={"crop": [0.1, 0, 0.9, 1], "split_x": None})
    assert changed.status_code == 200, changed.text
    assert changed.json()["ocr_text"] is None
    assert changed.json()["ocr_corrected"] is False
    assert db_session.get(DocumentImage, page["id"]).ocr_lines is None


def camera_mpo():
    """A synthetic camera JPEG saved as MPO: a main image plus an embedded preview."""
    buf = io.BytesIO()
    Image.new("RGB", (120, 80), (200, 180, 150)).save(
        buf, format="MPO", save_all=True, append_images=[Image.new("RGB", (60, 40))])
    buf.seek(0)
    return buf


def test_camera_jpeg_saved_as_mpo_is_accepted_as_a_plain_jpeg(client, db_session, document, private_media_root):
    res = client.post(
        f"/api/documents/{document.id}/images",
        files={"file": ("DSC_0375.JPG", camera_mpo(), "image/jpeg")},
        data={"position": "1"},
    )
    assert res.status_code == 201, res.text
    image = db_session.get(DocumentImage, res.json()["id"])
    # Readers and the OCR worker only ever see a plain JPEG of the main picture.
    with Image.open(private_media_root / image.image_key) as stored:
        assert (stored.format, stored.size) == ("JPEG", (120, 80))


def test_upload_prepares_files_before_locking_document(client, db_session, document, fake_image, monkeypatch):
    # Slow decoding should finish before the first database lock is taken.
    prepare = document_images._process_and_save
    statements = []

    def record_statement(_connection, _cursor, statement, _parameters, _context, _executemany):
        statements.append(statement)

    def inspect_lock_timing(*args):
        assert not any("FOR UPDATE" in statement.upper() for statement in statements)
        return prepare(*args)

    monkeypatch.setattr(document_images, "_process_and_save", inspect_lock_timing)
    event.listen(db_session.bind, "before_cursor_execute", record_statement)
    try:
        response = client.post(
            f"/api/documents/{document.id}/images",
            files={"file": ("page.jpg", fake_image, "image/jpeg")},
            data={"position": "1"},
        )
    finally:
        event.remove(db_session.bind, "before_cursor_execute", record_statement)
    assert response.status_code == 201


def test_upload_invalidates_and_removes_old_pdf(client, db_session, document, fake_image, private_media_root):
    # A newly uploaded page makes the previously published PDF incomplete.
    pdf = private_media_root / "ocr" / str(document.id) / "searchable-old.pdf"
    pdf.parent.mkdir(parents=True)
    pdf.write_bytes(b"%PDF-1.4 old")
    document.ocr_pdf_key = f"ocr/{document.id}/{pdf.name}"
    db_session.commit()

    response = client.post(
        f"/api/documents/{document.id}/images",
        files={"file": ("new.jpg", fake_image, "image/jpeg")},
        data={"position": "1"},
    )

    assert response.status_code == 201
    db_session.refresh(document)
    assert document.ocr_pdf_key is None
    assert not pdf.exists()
    assert client.get(f"/api/documents/{document.id}/searchable-pdf").status_code == 404


def test_failed_upload_keeps_old_pdf(client, db_session, document, fake_image, private_media_root):
    _upload(client, document, fake_image)
    stored_files = set((private_media_root / "documents" / str(document.id)).rglob("*.*"))
    pdf = private_media_root / "ocr" / str(document.id) / "searchable-old.pdf"
    pdf.parent.mkdir(parents=True)
    pdf.write_bytes(b"%PDF-1.4 old")
    document.ocr_pdf_key = f"ocr/{document.id}/{pdf.name}"
    db_session.commit()

    fake_image.seek(0)
    response = client.post(
        f"/api/documents/{document.id}/images",
        files={"file": ("duplicate.jpg", fake_image, "image/jpeg")},
        data={"position": "1"},
    )

    assert response.status_code == 409
    db_session.refresh(document)
    assert document.ocr_pdf_key == f"ocr/{document.id}/{pdf.name}"
    assert pdf.exists()
    assert set((private_media_root / "documents" / str(document.id)).rglob("*.*")) == stored_files


def test_upload_with_page_label(client, document, fake_image):
    res = client.post(
        f"/api/documents/{document.id}/images",
        files={"file": ("DSC_0162.jpg", fake_image, "image/jpeg")},
        data={"position": "1", "page_label": "6-7"},
    )
    assert res.status_code == 201
    assert res.json()["page_label"] == "6-7"


def test_upload_applies_exif_rotation_before_ocr(client, db_session, document, private_media_root):
    # The original keeps the camera's orientation tag; the OCR copy must have
    # upright pixels because its newly encoded JPEG does not carry that tag.
    source = Image.new("RGB", (40, 20), "red")
    for x in range(20, 40):
        for y in range(20):
            source.putpixel((x, y), (0, 0, 255))
    exif = Image.Exif()
    exif[274] = 3  # The camera requests a 180-degree display rotation.
    raw = io.BytesIO()
    source.save(raw, format="JPEG", exif=exif)

    response = client.post(
        f"/api/documents/{document.id}/images",
        files={"file": ("rotated.jpg", raw.getvalue(), "image/jpeg")},
        data={"position": "1"},
    )

    assert response.status_code == 201
    image = db_session.get(DocumentImage, response.json()["id"])
    with Image.open(private_media_root / image.original_key) as original:
        assert original.getexif().get(274) == 3
    with Image.open(private_media_root / image.image_key) as derivative:
        assert derivative.getexif().get(274) is None
        red, _, blue = derivative.getpixel((5, 5))
        assert blue > red


def test_nef_upload_keeps_raw_and_serves_full_size_jpeg(client, db_session, document, private_media_root, monkeypatch):
    # A synthetic RAW decoder proves the upload path without storing client scans in tests.
    import numpy as np

    class FakeRaw:
        sizes = SimpleNamespace(width=120, height=100)

        def __enter__(self):
            return self

        def __exit__(self, *_):
            return None

        def postprocess(self, **_):
            return np.full((100, 120, 3), 180, dtype=np.uint8)

    monkeypatch.setattr(document_images.rawpy, "imread", lambda _: FakeRaw())
    raw = b"II*\x00synthetic RAW data"
    response = client.post(
        f"/api/documents/{document.id}/images",
        files={"file": ("page.NEF", raw, "application/octet-stream")},
        data={"position": "1"},
    )

    assert response.status_code == 201
    image = db_session.get(DocumentImage, response.json()["id"])
    assert (private_media_root / image.original_key).read_bytes() == raw
    with Image.open(private_media_root / image.image_key) as derivative:
        assert derivative.size == (120, 100)
    assert response.json()["filename"] == "page"


def test_invalid_nef_does_not_write_an_original(client, document, private_media_root):
    response = client.post(
        f"/api/documents/{document.id}/images",
        files={"file": ("broken.NEF", b"not a RAW file", "application/octet-stream")},
        data={"position": "1"},
    )
    assert response.status_code == 422
    assert not (private_media_root / "documents" / str(document.id)).exists()


@pytest.mark.parametrize("filename,content_type,expected_status", [
    ("broken.jpg", "image/jpeg", 422),
    ("broken.png", "image/png", 422),
    ("broken.txt", "text/plain", 415),
])
def test_invalid_page_upload_leaves_no_files(client, document, private_media_root, filename, content_type, expected_status):
    # Validation must reject corrupt or unsupported files before saving an original.
    response = client.post(
        f"/api/documents/{document.id}/images",
        files={"file": (filename, b"not an image", content_type)},
        data={"position": "1"},
    )
    assert response.status_code == expected_status
    assert not (private_media_root / "documents" / str(document.id)).exists()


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


def test_duplicate_filename_does_not_replace_existing_files(client, db_session, document, fake_image, private_media_root):
    # Both uploads have the same displayed name, but rejected staging must not overwrite the first page.
    first = client.post(
        f"/api/documents/{document.id}/images",
        files={"file": ("page.jpg", fake_image, "image/jpeg")},
        data={"position": "1"},
    )
    assert first.status_code == 201
    saved = db_session.get(DocumentImage, first.json()["id"])
    original_path = private_media_root / saved.original_key
    original_bytes = original_path.read_bytes()
    stored_files = set((private_media_root / "documents" / str(document.id)).rglob("*.*"))

    replacement = io.BytesIO()
    Image.new("RGB", (100, 100), color="blue").save(replacement, format="JPEG")
    response = client.post(
        f"/api/documents/{document.id}/images",
        files={"file": ("page.jpg", replacement.getvalue(), "image/jpeg")},
        data={"position": "2"},
    )

    assert response.status_code == 409
    assert original_path.read_bytes() == original_bytes
    assert set((private_media_root / "documents" / str(document.id)).rglob("*.*")) == stored_files


def test_failed_conversion_removes_partial_files(client, document, fake_image, private_media_root, monkeypatch):
    # The original and any partly written derivative must disappear when conversion fails.
    def fail_conversion(_image, full, _thumbnail):
        full.write_bytes(b"partial")
        raise OSError("synthetic conversion failure")

    monkeypatch.setattr(document_images.media, "save_derivatives", fail_conversion)
    with pytest.raises(OSError, match="synthetic conversion failure"):
        client.post(
            f"/api/documents/{document.id}/images",
            files={"file": ("page.jpg", fake_image, "image/jpeg")},
            data={"position": "1"},
        )
    assert not list((private_media_root / "documents" / str(document.id)).rglob("*.*"))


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


def test_list_images_includes_text_lines_with_their_boxes(client, db_session, document, fake_image):
    res = client.post(f"/api/documents/{document.id}/images",
                      files={"file": ("page.jpg", fake_image, "image/jpeg")}, data={"position": "1"})
    image = db_session.get(DocumentImage, res.json()["id"])
    image.ocr_lines = [
        {"bbox": [10, 20, 300, 60], "words": [
            {"text": "Received", "bbox": [10, 20, 120, 60], "space_before": False},
            {"text": "salt", "bbox": [130, 20, 300, 60], "space_before": True}]},
        {"bbox": [10, 70, 300, 110], "words": []},  # a box without text is left out
    ]
    db_session.commit()

    body = client.get(f"/api/documents/{document.id}/images").json()[0]
    assert body["text_lines"] == [{"text": "Received salt", "bbox": [10, 20, 300, 60], "outline": None}]
    assert "ocr_lines" not in body


def test_text_lines_include_the_outline_of_slanted_lines(client, db_session, document, fake_image):
    res = client.post(f"/api/documents/{document.id}/images",
                      files={"file": ("page.jpg", fake_image, "image/jpeg")}, data={"position": "1"})
    image = db_session.get(DocumentImage, res.json()["id"])
    outline = [[10, 60], [300, 20], [300, 40], [10, 80]]
    image.ocr_lines = [
        {"bbox": [10, 20, 300, 80], "outline": outline,
         "words": [{"text": "Received", "bbox": [10, 20, 300, 80], "space_before": False}]},
        {"bbox": [10, 90, 300, 120], "outline": [[1, 2]],  # not a usable shape
         "words": [{"text": "salt", "bbox": [10, 90, 300, 120], "space_before": False}]},
    ]
    db_session.commit()

    lines = client.get(f"/api/documents/{document.id}/images").json()[0]["text_lines"]
    assert lines[0]["outline"] == outline
    assert lines[1]["outline"] is None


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

# --- PATCH ---

def _upload(client, document, fake_image, position=1, page_label=None):
    fake_image.seek(0)
    data = {"position": str(position)}
    if page_label is not None:
        data["page_label"] = page_label
    res = client.post(
        f"/api/documents/{document.id}/images",
        files={"file": (f"page{position}.jpg", fake_image, "image/jpeg")},
        data=data,
    )
    assert res.status_code == 201
    return res.json()["id"]


def test_new_page_after_saved_ocr_queues_only_missing_page(client, document, fake_image, db_session):
    first_id = _upload(client, document, fake_image, position=1)
    first = db_session.get(DocumentImage, first_id)
    first.ocr_lines = []  # Existing blank pages are still completed OCR work.
    first.ocr_text = ""
    db_session.commit()

    _upload(client, document, fake_image, position=2)
    response = client.post(f"/api/documents/{document.id}/complete-upload")

    assert response.status_code == 201
    assert response.json()["engine"] == "incremental"
    assert response.json()["pages_total"] == 2


def test_changing_published_crop_reocr_only_that_image(client, document, fake_image, db_session, private_media_root):
    first_id = _upload(client, document, fake_image, position=1)
    second_id = _upload(client, document, fake_image, position=2)
    for image_id in (first_id, second_id):
        page = db_session.get(DocumentImage, image_id)
        page.ocr_lines = []
        page.ocr_text = "previous text"
    pdf = private_media_root / "ocr" / str(document.id) / "searchable-old.pdf"
    pdf.parent.mkdir(parents=True)
    pdf.write_bytes(b"%PDF-1.4 old")
    document.ocr_pdf_key = f"ocr/{document.id}/{pdf.name}"
    db_session.commit()

    response = client.put(f"/api/documents/{document.id}/images/{second_id}/ocr-region", json={
        "crop": [0.1, 0.1, 0.9, 0.9], "split_x": 0.5,
    })

    assert response.status_code == 200, response.text
    assert db_session.get(DocumentImage, first_id).ocr_lines == []
    assert db_session.get(DocumentImage, second_id).ocr_lines is None
    job = db_session.query(OcrJob).filter_by(document_id=document.id).one()
    assert job.engine == "incremental"
    assert job.status == "pending"
    assert not pdf.exists()


def test_patch_updates_position(client, document, fake_image):
    image_id = _upload(client, document, fake_image, position=1)
    res = client.patch(f"/api/documents/{document.id}/images/{image_id}", json={"position": 7})
    assert res.status_code == 200
    assert res.json()["position"] == 7


def test_patch_updates_page_label(client, document, fake_image):
    image_id = _upload(client, document, fake_image, position=1)
    res = client.patch(f"/api/documents/{document.id}/images/{image_id}", json={"page_label": "4v"})
    assert res.status_code == 200
    assert res.json()["page_label"] == "4v"


def test_patch_partial_leaves_other_fields(client, document, fake_image):
    image_id = _upload(client, document, fake_image, position=1, page_label="cover")
    res = client.patch(f"/api/documents/{document.id}/images/{image_id}", json={"position": 3})
    assert res.status_code == 200
    body = res.json()
    assert body["position"] == 3
    assert body["page_label"] == "cover"


def test_patch_clears_page_label(client, document, fake_image):
    image_id = _upload(client, document, fake_image, position=1, page_label="cover")
    res = client.patch(f"/api/documents/{document.id}/images/{image_id}", json={"page_label": None})
    assert res.status_code == 200
    assert res.json()["page_label"] is None


def test_patch_missing_image_returns_404(client, document):
    res = client.patch(f"/api/documents/{document.id}/images/99999", json={"position": 1})
    assert res.status_code == 404


# --- DELETE ---

def test_delete_returns_204(client, document, fake_image):
    image_id = _upload(client, document, fake_image)
    res = client.delete(f"/api/documents/{document.id}/images/{image_id}")
    assert res.status_code == 204


def test_delete_image_no_longer_in_list(client, document, fake_image):
    image_id = _upload(client, document, fake_image)
    client.delete(f"/api/documents/{document.id}/images/{image_id}")
    ids = [img["id"] for img in client.get(f"/api/documents/{document.id}/images").json()]
    assert image_id not in ids


def test_delete_nulls_ocr_pdf_key(client, document, fake_image, db_session):
    image_id = _upload(client, document, fake_image)
    document.ocr_pdf_key = "documents/1/scan.pdf"
    db_session.commit()
    client.delete(f"/api/documents/{document.id}/images/{image_id}")

    db_session.refresh(document)
    assert document.ocr_pdf_key is None


def test_delete_page_requeues_remaining_pages_and_removes_pdf(client, document, fake_image, db_session, private_media_root):
    first_id = _upload(client, document, fake_image, position=1)
    _upload(client, document, fake_image, position=2)
    pdf = private_media_root / "ocr" / str(document.id) / "searchable-old.pdf"
    pdf.parent.mkdir(parents=True)
    pdf.write_bytes(b"%PDF-1.4 old")
    document.ocr_pdf_key = f"ocr/{document.id}/{pdf.name}"
    db_session.commit()

    response = client.delete(f"/api/documents/{document.id}/images/{first_id}")

    assert response.status_code == 204
    db_session.refresh(document)
    assert document.ocr_pdf_key is None
    assert not pdf.exists()
    jobs = db_session.query(OcrJob).filter_by(document_id=document.id).all()
    assert len(jobs) == 1
    assert jobs[0].status == "pending"
    assert jobs[0].pages_total == 1
    assert jobs[0].engine == "gemini"  # Legacy pages have no saved positions.


def test_delete_page_with_saved_ocr_lines_queues_pdf_only(client, document, fake_image, db_session):
    first_id = _upload(client, document, fake_image, position=1)
    second_id = _upload(client, document, fake_image, position=2)
    db_session.get(DocumentImage, second_id).ocr_lines = []
    document.ocr_pdf_key = f"ocr/{document.id}/searchable-old.pdf"
    db_session.commit()

    assert client.delete(f"/api/documents/{document.id}/images/{first_id}").status_code == 204
    job = db_session.query(OcrJob).filter_by(document_id=document.id).one()
    assert job.engine == "pdf_rebuild"
    assert job.pages_total == 1


def test_delete_during_assembly_does_not_start_ocr(client, document, fake_image, db_session):
    # Before complete-upload, editors can replace a page without locking uploads behind OCR.
    first_id = _upload(client, document, fake_image, position=1)
    _upload(client, document, fake_image, position=2)
    assert client.delete(f"/api/documents/{document.id}/images/{first_id}").status_code == 204
    assert db_session.query(OcrJob).filter_by(document_id=document.id).count() == 0
    _upload(client, document, fake_image, position=3)


def test_delete_last_page_does_not_queue_ocr(client, document, fake_image, db_session):
    image_id = _upload(client, document, fake_image)

    assert client.delete(f"/api/documents/{document.id}/images/{image_id}").status_code == 204
    assert db_session.query(OcrJob).filter_by(document_id=document.id).count() == 0


def test_delete_missing_image_returns_404(client, document):
    res = client.delete(f"/api/documents/{document.id}/images/99999")
    assert res.status_code == 404


# --- OCR coordination ---

def _add_ocr_job(db_session, document, status="pending"):
    job = OcrJob(document_id=document.id, engine="gemini", pages_total=1, status=status)
    db_session.add(job)
    db_session.commit()
    return job


def test_delete_with_processing_job_returns_409(client, document, fake_image, db_session):
    image_id = _upload(client, document, fake_image)
    _add_ocr_job(db_session, document, status="processing")
    res = client.delete(f"/api/documents/{document.id}/images/{image_id}")
    assert res.status_code == 409


def test_delete_cancels_pending_ocr_job(client, document, fake_image, db_session):
    image_id = _upload(client, document, fake_image)
    job = _add_ocr_job(db_session, document, status="pending")
    client.delete(f"/api/documents/{document.id}/images/{image_id}")
    db_session.refresh(job)
    assert job.status == "cancelled"


def test_delete_replaces_pending_job_for_remaining_pages(client, document, fake_image, db_session):
    first_id = _upload(client, document, fake_image, position=1)
    _upload(client, document, fake_image, position=2)
    old_job = _add_ocr_job(db_session, document, status="pending")

    assert client.delete(f"/api/documents/{document.id}/images/{first_id}").status_code == 204
    db_session.refresh(old_job)
    assert old_job.status == "cancelled"
    jobs = db_session.query(OcrJob).filter_by(document_id=document.id).order_by(OcrJob.id).all()
    assert len(jobs) == 2
    assert jobs[-1].status == "pending"
    assert jobs[-1].pages_total == 1


def test_upload_waits_for_active_ocr(client, document, fake_image, db_session, private_media_root):
    # A worker already processing a document could otherwise publish a PDF
    # that excludes the new page after the upload clears the old key.
    _add_ocr_job(db_session, document, status="processing")
    response = client.post(
        f"/api/documents/{document.id}/images",
        files={"file": ("late.jpg", fake_image, "image/jpeg")},
        data={"position": "1"},
    )
    assert response.status_code == 409
    assert client.get(f"/api/documents/{document.id}/images").json() == []
    assert not list((private_media_root / "documents" / str(document.id)).rglob("*.*"))


def test_patch_position_with_processing_job_returns_409(client, document, fake_image, db_session):
    image_id = _upload(client, document, fake_image, position=1)
    _add_ocr_job(db_session, document, status="processing")
    res = client.patch(f"/api/documents/{document.id}/images/{image_id}", json={"position": 2})
    assert res.status_code == 409


def test_patch_position_preserves_pending_ocr_job(client, document, fake_image, db_session):
    image_id = _upload(client, document, fake_image, position=1)
    job = _add_ocr_job(db_session, document, status="pending")
    client.patch(f"/api/documents/{document.id}/images/{image_id}", json={"position": 2})
    db_session.refresh(job)
    assert job.status == "pending"


def test_patch_position_nulls_ocr_pdf_key(client, document, fake_image, db_session):
    image_id = _upload(client, document, fake_image, position=1)
    document.ocr_pdf_key = f"ocr/{document.id}/searchable-1.pdf"
    db_session.commit()
    client.patch(f"/api/documents/{document.id}/images/{image_id}", json={"position": 2})
    db_session.refresh(document)
    assert document.ocr_pdf_key is None
    jobs = db_session.query(OcrJob).filter_by(document_id=document.id).all()
    assert len(jobs) == 1
    assert jobs[0].status == "pending"
    assert jobs[0].engine == "gemini"  # Pages OCR'd before the migration still run normally.


def test_patch_position_with_saved_lines_queues_pdf_only(client, document, fake_image, db_session):
    image_id = _upload(client, document, fake_image, position=1)
    db_session.get(DocumentImage, image_id).ocr_lines = []
    document.ocr_pdf_key = f"ocr/{document.id}/searchable-old.pdf"
    db_session.commit()

    assert client.patch(f"/api/documents/{document.id}/images/{image_id}", json={"position": 2}).status_code == 200
    job = db_session.query(OcrJob).filter_by(document_id=document.id).one()
    assert job.engine == "pdf_rebuild"


def test_patch_same_position_does_not_cancel_ocr(client, document, fake_image, db_session):
    image_id = _upload(client, document, fake_image, position=1)
    job = _add_ocr_job(db_session, document, status="pending")
    res = client.patch(f"/api/documents/{document.id}/images/{image_id}", json={"position": 1})
    assert res.status_code == 200
    db_session.refresh(job)
    assert job.status == "pending"


# --- Reordering a document's pages (#78) ---

def _order(client, document, ids):
    return client.put(f"/api/documents/{document.id}/images/order", json={"image_ids": ids})


def _listed(client, document):
    return [(page["id"], page["position"]) for page in client.get(f"/api/documents/{document.id}/images").json()]


def _published_pdf(db_session, document, private_media_root):
    pdf = private_media_root / "ocr" / str(document.id) / "searchable-old.pdf"
    pdf.parent.mkdir(parents=True, exist_ok=True)
    pdf.write_bytes(b"%PDF-1.4 old")
    document.ocr_pdf_key = f"ocr/{document.id}/{pdf.name}"
    db_session.commit()
    return pdf


def test_reorder_saves_the_full_new_order_and_returns_it(client, document, fake_image):
    a, b, c = (_upload(client, document, fake_image, position=n) for n in (1, 2, 3))
    # Reversing swaps every position, which a row-by-row update could not do directly.
    response = _order(client, document, [c, b, a])
    assert response.status_code == 200
    assert [(page["id"], page["position"]) for page in response.json()] == [(c, 1), (b, 2), (a, 3)]
    assert _listed(client, document) == [(c, 1), (b, 2), (a, 3)]


@pytest.mark.parametrize("make_ids", [
    lambda a, b, c, other: [a, b],          # a page left out
    lambda a, b, c, other: [a, b, c, a],    # a page twice
    lambda a, b, c, other: [a, b, other],   # a page of another document
    lambda a, b, c, other: [a, b, c, 2147483647],  # an unknown page
    lambda a, b, c, other: [],              # no pages
])
def test_reorder_rejects_anything_but_exactly_this_documents_pages(client, db_session, document, fake_image, make_ids):
    other_document = Document(reference="T 70/98")
    db_session.add(other_document)
    db_session.commit()
    other = _upload(client, other_document, fake_image, position=1)
    a, b, c = (_upload(client, document, fake_image, position=n) for n in (1, 2, 3))
    before = _listed(client, document)

    assert _order(client, document, make_ids(a, b, c, other)).status_code == 422
    assert _listed(client, document) == before


def test_reorder_unknown_or_deleted_document_returns_404(client, db_session, document, fake_image):
    page = _upload(client, document, fake_image)
    assert client.put("/api/documents/2147483647/images/order", json={"image_ids": [page]}).status_code == 404
    assert client.delete(f"/api/documents/{document.id}").status_code == 204
    assert _order(client, document, [page]).status_code == 404


def test_reorder_hides_old_pdf_and_queues_a_rebuild(client, db_session, document, fake_image, private_media_root):
    a, b = (_upload(client, document, fake_image, position=n) for n in (1, 2))
    for page_id in (a, b):
        db_session.get(DocumentImage, page_id).ocr_lines = []  # OCR results are saved for both pages.
    pdf = _published_pdf(db_session, document, private_media_root)

    assert _order(client, document, [b, a]).status_code == 200
    db_session.refresh(document)
    assert document.ocr_pdf_key is None
    assert not pdf.exists()
    job = db_session.query(OcrJob).filter_by(document_id=document.id).one()
    assert (job.status, job.engine, job.pages_total) == ("pending", "pdf_rebuild", 2)


def test_reorder_with_pending_job_adds_no_second_job(client, db_session, document, fake_image):
    a, b = (_upload(client, document, fake_image, position=n) for n in (1, 2))
    _add_ocr_job(db_session, document)  # The queued job reads the order when it runs.
    assert _order(client, document, [b, a]).status_code == 200
    assert db_session.query(OcrJob).filter_by(document_id=document.id).count() == 1


def test_reorder_while_ocr_is_processing_returns_409_and_changes_nothing(client, db_session, document, fake_image):
    a, b = (_upload(client, document, fake_image, position=n) for n in (1, 2))
    _add_ocr_job(db_session, document, status="processing")
    assert _order(client, document, [b, a]).status_code == 409
    assert _listed(client, document) == [(a, 1), (b, 2)]


def test_reorder_with_unchanged_order_keeps_the_pdf(client, db_session, document, fake_image, private_media_root):
    a, b = (_upload(client, document, fake_image, position=n) for n in (2, 5))
    pdf = _published_pdf(db_session, document, private_media_root)

    # Same order: numbering gaps close, but the published PDF still matches.
    assert _order(client, document, [a, b]).status_code == 200
    assert _listed(client, document) == [(a, 1), (b, 2)]
    db_session.refresh(document)
    assert document.ocr_pdf_key is not None and pdf.exists()
    assert db_session.query(OcrJob).filter_by(document_id=document.id).count() == 0


def test_delete_renumbers_remaining_pages_from_one(client, document, fake_image):
    a, b, c, d = (_upload(client, document, fake_image, position=n) for n in (1, 2, 3, 4))
    assert client.delete(f"/api/documents/{document.id}/images/{b}").status_code == 204
    assert _listed(client, document) == [(a, 1), (c, 2), (d, 3)]


@pytest.mark.parametrize("positions", [(0, 1), (0, 2), (-3, 0, 2), (1, 2, 3)])
def test_reorder_works_from_zero_based_negative_or_sparse_positions(client, document, fake_image, positions):
    # The upload API accepts any integer position, so renumbering must not
    # assume every existing position is 1 or more.
    ids = [_upload(client, document, fake_image, position=position) for position in positions]

    same_order = _order(client, document, ids)
    assert same_order.status_code == 200, same_order.text
    assert _listed(client, document) == [(page_id, number) for number, page_id in enumerate(ids, start=1)]

    reversed_order = _order(client, document, ids[::-1])
    assert reversed_order.status_code == 200, reversed_order.text
    assert _listed(client, document) == [(page_id, number) for number, page_id in enumerate(ids[::-1], start=1)]


def test_delete_renumbers_zero_based_pages(client, document, fake_image):
    first, second, third = (_upload(client, document, fake_image, position=n) for n in (0, 1, 2))
    assert client.delete(f"/api/documents/{document.id}/images/{second}").status_code == 204
    assert _listed(client, document) == [(first, 1), (third, 2)]


@pytest.mark.parametrize("text", ["Corrected harbour register", ""])
def test_transcript_persists_and_invalidates_derived_content(client, db_session, document, fake_image, private_media_root, text):
    page = client.post(f"/api/documents/{document.id}/images", files={"file": ("page.jpg", fake_image, "image/jpeg")}, data={"position": 1}).json()
    image = db_session.get(DocumentImage, page["id"])
    image.ocr_text = "Wrong text"
    image.ocr_lines = [{"bbox": [0, 0, 10, 10], "words": []}]
    document.summary = "Stale summary"
    document.keywords = ["harbour"]
    pdf = private_media_root / "ocr" / str(document.id) / "searchable-old.pdf"
    pdf.parent.mkdir(parents=True)
    pdf.write_bytes(b"old")
    document.ocr_pdf_key = f"ocr/{document.id}/{pdf.name}"
    db_session.commit()
    path = f"/api/documents/{document.id}/images/{image.id}/transcript"
    result = client.put(path, json={"ocr_text": text, "expected_text": "Wrong text"})
    assert result.status_code == 200, result.text
    db_session.expire_all()
    assert client.get(f"/api/documents/{document.id}/images").json()[0]["ocr_text"] == text
    assert client.get(f"/api/documents/{document.id}").json()["summary"] is None
    # Keywords come from the same text as the summary, so they go with it.
    assert client.get(f"/api/documents/{document.id}").json()["keywords"] == []
    assert client.get(f"/api/documents/{document.id}/searchable-pdf").status_code == 404
    assert image.ocr_corrected and image.ocr_lines == []
    assert not pdf.exists()
    # Future retries treat the corrected page as complete, never as missing OCR.
    job = client.post(f"/api/documents/{document.id}/complete-upload").json()
    assert job["engine"] == "pdf_rebuild"


@pytest.mark.parametrize("job_status", ["pending", "processing"])
def test_transcript_rejects_active_ocr(client, db_session, document, fake_image, job_status):
    page = client.post(f"/api/documents/{document.id}/images", files={"file": ("page.jpg", fake_image, "image/jpeg")}, data={"position": 1}).json()
    db_session.add(OcrJob(document_id=document.id, engine="gemini", status=job_status, pages_total=1, pages_done=0))
    db_session.commit()
    result = client.put(f"/api/documents/{document.id}/images/{page['id']}/transcript", json={"ocr_text": "Draft", "expected_text": None})
    assert result.status_code == 409
    assert db_session.get(DocumentImage, page["id"]).ocr_text is None


def test_transcript_validates_target_and_detects_stale_edits(client, db_session, document, fake_image):
    page = client.post(f"/api/documents/{document.id}/images", files={"file": ("page.jpg", fake_image, "image/jpeg")}, data={"position": 1}).json()
    path = f"/api/documents/{document.id}/images/{page['id']}/transcript"
    payload = {"ocr_text": "Correction", "expected_text": None}
    assert client.put(path, json=payload).status_code == 200
    assert client.put(path, json={**payload, "ocr_text": "Lost update"}).status_code == 409
    assert client.put(path, json={"ocr_text": None, "expected_text": "Correction"}).status_code == 422
    assert client.put(path, json={"ocr_text": "x" * 200001, "expected_text": "Correction"}).status_code == 422
    other = Document(reference="OTHER")
    db_session.add(other); db_session.commit()
    assert client.put(f"/api/documents/{other.id}/images/{page['id']}/transcript", json=payload).status_code == 404
    assert client.put(f"/api/documents/{document.id}/images/999999/transcript", json=payload).status_code == 404
    client.delete(f"/api/documents/{document.id}")
    assert client.put(path, json=payload).status_code == 404
