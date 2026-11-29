from contextlib import nullcontext
from pathlib import Path

import pytest
from PIL import Image
import pdfplumber

from app import worker
from app.pipeline.engines import FakeEngine
from app.pipeline.hocr import Line, Word, lines_to_json

FIXTURE = Path(__file__).parent / "fixtures" / "sample.hocr"


class _Result:
    def __init__(self, rows):
        self.rows = rows

    def fetchall(self):
        return self.rows

    def fetchone(self):
        return self.rows[0] if self.rows else None


class _Connection:
    def __init__(self, image_key, document_deleted=False, rows=None, document_ocr=None):
        self.image_key = image_key
        self.document_deleted = document_deleted
        self.rows = rows
        self.document_ocr = document_ocr or {"ocr_notes": None, "ocr_example_key": None, "ocr_example_text": None}
        self.writes = []

    def transaction(self):
        return nullcontext()

    def execute(self, sql, params=None):
        if sql.lstrip().startswith("SELECT id, image_key"):
            return _Result(self.rows if self.rows is not None else [{"id": 11, "image_key": self.image_key, "ocr_lines": None}])
        if sql.lstrip().startswith("SELECT ocr_text FROM document_images"):
            return _Result([{"ocr_text": "A transcription of the page."}] if self.rows is None else [])
        if sql.lstrip().startswith("SELECT ocr_notes"):
            return _Result([self.document_ocr])
        if sql.lstrip().startswith("SELECT deleted_at FROM documents"):
            deleted_at = object() if self.document_deleted else None
            return _Result([{"deleted_at": deleted_at}])
        if sql.lstrip().startswith("SELECT id FROM documents"):
            return _Result([] if self.document_deleted else [{"id": 7}])
        self.writes.append((sql, params))
        return _Result([])


def test_media_file_rejects_paths_outside_mount(tmp_path):
    # Database keys must not let a compromised row read arbitrary host files.
    media = tmp_path / "media"
    media.mkdir()
    image = media / "page.png"
    image.write_bytes(b"test")
    assert worker._media_file(media, "page.png") == image
    for key in ("", ".", "../outside.png", "/etc/passwd", "C:/outside.png", "sub\\page.png"):
        with pytest.raises(ValueError):
            worker._media_file(media, key)


def test_process_job_stores_text_and_finished_pdf(tmp_path, monkeypatch):
    # A synthetic page exercises the filesystem/DB adapter without OpenRouter.
    media = tmp_path / "media"
    image_path = media / "documents" / "7" / "page.png"
    image_path.parent.mkdir(parents=True)
    Image.new("RGB", (800, 1200), "white").save(image_path)
    connection = _Connection("documents/7/page.png")
    monkeypatch.setattr(worker, "GeminiEngine", lambda _api_key, **_: FakeEngine(FIXTURE))

    worker._process_job(
        connection,
        {"id": 9, "document_id": 7, "engine": "gemini", "pages_total": 1},
        media,
    )

    assert (media / "ocr" / "7" / "searchable-9.pdf").is_file()
    assert any("UPDATE document_images" in sql and "quick" in params[0] for sql, params in connection.writes)
    saved_lines = next(params[1].obj for sql, params in connection.writes if "UPDATE document_images" in sql)
    assert any(
        word["text"] == "quick" and len(word["bbox"]) == 4
        for line in saved_lines for word in line["words"]
    )
    assert any("UPDATE documents" in sql and params[0] == "ocr/7/searchable-9.pdf" for sql, params in connection.writes)
    assert any("summary = COALESCE" in sql and params[1] == "Fixture document summary." for sql, params in connection.writes)
    # Keywords are saved with the summary from the same description.
    assert any("keywords = COALESCE" in sql and params[2] == ["Cape Coast Castle", "brandy"] for sql, params in connection.writes)
    assert any("status = 'done'" in sql for sql, _ in connection.writes)


def test_pdf_rebuild_uses_saved_lines_in_current_page_order_without_ocr(tmp_path, monkeypatch):
    media = tmp_path / "media"
    pages = media / "documents" / "7"
    pages.mkdir(parents=True)
    for name in ("first.png", "second.png"):
        Image.new("RGB", (800, 1200), "white").save(pages / name)

    def saved(word):
        return lines_to_json([
            Line(bbox=(20, 20, 160, 55), words=[Word(word, (25, 25, 145, 50))])
        ])

    # The database already returned the new position order after a page edit.
    rows = [
        {"id": 12, "image_key": "documents/7/second.png", "ocr_lines": saved("Second")},
        {"id": 11, "image_key": "documents/7/first.png", "ocr_lines": saved("First")},
    ]
    connection = _Connection("unused", rows=rows)
    monkeypatch.setattr(
        worker, "GeminiEngine",
        lambda _key, **_: (_ for _ in ()).throw(AssertionError("OCR must not run")),
    )

    worker._process_job(
        connection, {"id": 9, "document_id": 7, "engine": "pdf_rebuild", "pages_total": 2}, media,
    )

    with pdfplumber.open(media / "ocr" / "7" / "searchable-9.pdf") as pdf:
        assert len(pdf.pages) == 2
        assert "Second" in pdf.pages[0].extract_text()
        assert "First" in pdf.pages[1].extract_text()
    assert not any("UPDATE document_images" in sql for sql, _ in connection.writes)
    assert any("status = 'done'" in sql for sql, _ in connection.writes)


def test_incremental_job_only_recognizes_new_page_then_rebuilds_all_pages(tmp_path, monkeypatch):
    media = tmp_path / "media"
    pages = media / "documents" / "7"
    pages.mkdir(parents=True)
    for name in ("first.png", "new.png", "last.png"):
        Image.new("RGB", (800, 1200), "white").save(pages / name)

    def saved(word):
        return lines_to_json([Line(bbox=(20, 20, 180, 55), words=[Word(word, (25, 25, 170, 50))])])

    rows = [
        {"id": 11, "image_key": "documents/7/first.png", "ocr_lines": saved("First")},
        {"id": 12, "image_key": "documents/7/new.png", "ocr_lines": None},
        {"id": 13, "image_key": "documents/7/last.png", "ocr_lines": saved("Last")},
    ]
    calls = []

    class CountingEngine:
        def __init__(self, _key, **_):
            pass

        def recognize(self, _path):
            calls.append("recognized")
            return [Line(bbox=(20, 20, 180, 55), words=[Word("New", (25, 25, 170, 50))])]

    monkeypatch.setattr(worker, "GeminiEngine", CountingEngine)
    connection = _Connection("unused", rows=rows)
    worker._process_job(
        connection, {"id": 9, "document_id": 7, "engine": "incremental", "pages_total": 3}, media,
    )

    assert calls == ["recognized"]
    saved_pages = [(params[2], params[0]) for sql, params in connection.writes if "UPDATE document_images" in sql]
    assert saved_pages == [(12, "New")]
    progress = [params[0] for sql, params in connection.writes if "UPDATE ocr_jobs SET pages_done" in sql]
    assert progress == [2, 3]
    with pdfplumber.open(media / "ocr" / "7" / "searchable-9.pdf") as pdf:
        assert [page.extract_text().strip() for page in pdf.pages] == ["First", "New", "Last"]


def test_incremental_retry_with_all_saved_lines_does_not_call_ocr(tmp_path, monkeypatch):
    media = tmp_path / "media"
    image_path = media / "documents" / "7" / "page.png"
    image_path.parent.mkdir(parents=True)
    Image.new("RGB", (800, 1200), "white").save(image_path)
    rows = [{"id": 11, "image_key": "documents/7/page.png", "ocr_lines": []}]
    monkeypatch.setattr(
        worker, "GeminiEngine",
        lambda _key, **_: (_ for _ in ()).throw(AssertionError("Saved page must not be OCR'd again")),
    )

    connection = _Connection("unused", rows=rows)
    worker._process_job(
        connection, {"id": 10, "document_id": 7, "engine": "incremental", "pages_total": 1}, media,
    )

    assert (media / "ocr" / "7" / "searchable-10.pdf").is_file()
    assert not any("UPDATE document_images" in sql for sql, _ in connection.writes)


def test_process_job_rejects_missing_page(tmp_path):
    media = tmp_path / "media"
    media.mkdir()
    connection = _Connection("documents/7/missing.png")
    with pytest.raises(ValueError, match="missing"):
        worker._process_job(
            connection,
            {"id": 9, "document_id": 7, "engine": "gemini", "pages_total": 1},
            media,
        )
    assert connection.writes == []


def test_processing_job_for_deleted_document_is_cancelled_before_ocr(tmp_path, monkeypatch):
    media = tmp_path / "media"
    media.mkdir()
    connection = _Connection("documents/7/page.png", document_deleted=True)
    job = {"id": 9, "document_id": 7, "engine": "gemini", "pages_total": 1}
    claim_count = [0]

    def claim_once(_conn):
        if claim_count[0]:
            return None
        claim_count[0] += 1
        return job

    monkeypatch.setattr(worker, "_claim_job", claim_once)
    monkeypatch.setattr(
        worker,
        "GeminiEngine",
        lambda _api_key, **_: (_ for _ in ()).throw(AssertionError("OCR engine should not start")),
    )

    assert worker._run_available(connection, media) is True

    assert any("status = 'cancelled'" in sql for sql, _ in connection.writes)
    assert not any("UPDATE document_images" in sql for sql, _ in connection.writes)
    assert not (media / "ocr" / "7" / "searchable-9.pdf").exists()


def test_claim_uses_locked_pending_row():
    connection = _Connection("unused")
    assert worker._claim_job(connection) is None
    assert "FOR UPDATE SKIP LOCKED" in connection.writes[0][0]
    assert "status = 'pending'" in connection.writes[0][0]
    assert "document.deleted_at IS NULL" in connection.writes[0][0]


def test_empty_queue_is_reported_without_processing(tmp_path):
    # The main loop uses this result to log idle state only once per idle stretch.
    connection = _Connection("unused")
    assert worker._run_available(connection, tmp_path) is False
    assert len(connection.writes) == 1


@pytest.mark.parametrize("attempts, expected", [(1, "pending"), (2, "pending"), (3, "failed")])
def test_failure_retries_only_twice(attempts, expected):
    connection = _Connection("unused")
    worker._record_failure(
        connection,
        {"id": 5, "document_id": 7, "attempts": attempts},
        RuntimeError("test failure"),
    )
    update = next(sql for sql, _ in connection.writes if "UPDATE ocr_jobs SET status" in sql)
    params = next(params for sql, params in connection.writes if sql == update)
    assert params[0] == expected


def test_process_job_records_blank_page(tmp_path, monkeypatch):
    # A page with no detected lines is stored as blank (empty text) and doesn't fail the job.
    media = tmp_path / "media"
    image_path = media / "documents" / "7" / "page.png"
    image_path.parent.mkdir(parents=True)
    Image.new("RGB", (800, 1200), "white").save(image_path)
    connection = _Connection("documents/7/page.png")

    class _BlankEngine:
        def recognize(self, _image_path):
            return []

    monkeypatch.setattr(worker, "GeminiEngine", lambda _api_key, **_: _BlankEngine())

    worker._process_job(
        connection,
        {"id": 9, "document_id": 7, "engine": "gemini", "pages_total": 1},
        media,
    )

    assert (media / "ocr" / "7" / "searchable-9.pdf").is_file()
    assert any("UPDATE document_images" in sql and params[0] == "" for sql, params in connection.writes)
    assert any("status = 'done'" in sql for sql, _ in connection.writes)


def test_sqlalchemy_database_url_is_accepted(monkeypatch):
    monkeypatch.setattr(worker.settings, "DATABASE_URL", "postgresql+psycopg://archive:pw@db:5432/archive")
    assert worker._database_url() == "postgresql://archive:pw@db:5432/archive"


@pytest.mark.parametrize("engine", ["gemini", "incremental", "pdf_rebuild"])
def test_corrected_pages_are_never_recognized_or_published_as_stale_pdf(tmp_path, monkeypatch, engine):
    media = tmp_path / "media"
    media.mkdir()
    Image.new("RGB", (100, 100), "white").save(media / "page.png")
    connection = _Connection("unused", rows=[{
        "id": 11, "image_key": "page.png", "ocr_lines": [], "ocr_corrected": True,
    }])
    monkeypatch.setattr(worker, "GeminiEngine", lambda _key, **_: (_ for _ in ()).throw(AssertionError("Corrected page must not call OCR")))
    worker._process_job(connection, {"id": 9, "document_id": 7, "engine": engine, "pages_total": 1}, media)
    assert not any("UPDATE document_images" in sql for sql, _ in connection.writes)
    assert any("UPDATE documents" in sql and params[0] is None for sql, params in connection.writes)
    assert not (media / "ocr" / "7" / "searchable-9.pdf").exists()
    assert any("status = 'done'" in sql for sql, _ in connection.writes)


def test_engine_gets_the_documents_notes_and_example(tmp_path, monkeypatch):
    media = tmp_path / "media"
    (media / "documents" / "7" / "ocr-example").mkdir(parents=True)
    (media / "documents" / "7" / "ocr-example" / "hand.jpg").write_bytes(b"jpeg")
    created = []
    monkeypatch.setattr(worker, "GeminiEngine", lambda key, **options: created.append(options) or object())
    connection = _Connection("unused", document_ocr={
        "ocr_notes": "Names: Melvil", "ocr_example_key": "documents/7/ocr-example/hand.jpg", "ocr_example_text": "Gentlemen",
    })

    worker._gemini_for_document(connection, 7, media)

    assert created[0]["notes"] == "Names: Melvil"
    assert created[0]["example"] == ((media / "documents/7/ocr-example/hand.jpg").resolve(), "Gentlemen")


def test_a_missing_example_image_falls_back_to_the_shared_examples(tmp_path, monkeypatch):
    created = []
    monkeypatch.setattr(worker, "GeminiEngine", lambda key, **options: created.append(options) or object())
    connection = _Connection("unused", document_ocr={
        "ocr_notes": None, "ocr_example_key": "documents/7/ocr-example/gone.jpg", "ocr_example_text": "Gentlemen",
    })

    worker._gemini_for_document(connection, 7, tmp_path)

    assert created[0]["example"] is None
