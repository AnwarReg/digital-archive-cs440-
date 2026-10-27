from app.services import media


def test_remove_searchable_pdf_only_touches_own_document(private_media_root):
    own = private_media_root / "ocr" / "7" / "searchable-old.pdf"
    other = private_media_root / "ocr" / "8" / "searchable-other.pdf"
    own.parent.mkdir(parents=True)
    other.parent.mkdir(parents=True)
    own.write_bytes(b"old")
    other.write_bytes(b"other")

    # A malformed or cross-document database key must never target another file.
    media.remove_searchable_pdf("ocr/8/searchable-other.pdf", 7)
    media.remove_searchable_pdf("ocr/7/../../ocr/8/searchable-other.pdf", 7)
    assert own.exists() and other.exists()

    media.remove_searchable_pdf("ocr/7/searchable-old.pdf", 7)
    assert not own.exists()
    assert other.exists()
