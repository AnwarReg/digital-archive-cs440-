import io
from pathlib import Path
import pdfplumber
import pytest
from app.pipeline.hocr import Line, Word
from app.pipeline.textlayer import build_overlay

FONT_PATH = str(Path(__file__).parent.parent / 'app' / 'fonts' / 'DejaVuSans.ttf')


def _make_line(word_data: list[tuple[str, tuple, bool]]) -> Line:
    words = [Word(text=t, bbox=b, space_before=s) for t, b, s in word_data]
    x0 = min(w.bbox[0] for w in words)
    y0 = min(w.bbox[1] for w in words)
    x1 = max(w.bbox[2] for w in words)
    y1 = max(w.bbox[3] for w in words)
    return Line(bbox=(x0, y0, x1, y1), words=words)


def test_page_dimensions():
    line = _make_line([('hello', (10, 10, 100, 50), False)])
    pdf_bytes = build_overlay(
        lines=[line],
        page_width_pt=500.0,
        page_height_pt=700.0,
        render_dpi=72,
        font_path=FONT_PATH,
    )
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        assert abs(pdf.pages[0].width - 500.0) < 1.0
        assert abs(pdf.pages[0].height - 700.0) < 1.0


def test_word_text_present():
    line = _make_line([
        ('hello', (100, 200, 300, 280), False),
        ('world', (350, 200, 600, 280), True),
    ])
    pdf_bytes = build_overlay(
        lines=[line],
        page_width_pt=612.0,
        page_height_pt=792.0,
        render_dpi=72,
        font_path=FONT_PATH,
    )
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        words = pdf.pages[0].extract_words()
    texts = [w['text'] for w in words]
    assert 'hello' in texts
    assert 'world' in texts


def test_word_x_position():
    # At 72 DPI scale=1.0; word bbox x0=100px → x0=100pt in PDF
    line = _make_line([('hello', (100, 200, 300, 280), False)])
    pdf_bytes = build_overlay(
        lines=[line],
        page_width_pt=612.0,
        page_height_pt=792.0,
        render_dpi=72,
        font_path=FONT_PATH,
    )
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        words = pdf.pages[0].extract_words()
    hello = next(w for w in words if w['text'] == 'hello')
    assert abs(float(hello['x0']) - 100.0) < 8.0  # 8pt tolerance


def test_single_page_output():
    line = _make_line([('test', (10, 10, 100, 50), False)])
    pdf_bytes = build_overlay(
        lines=[line],
        page_width_pt=400.0,
        page_height_pt=600.0,
        render_dpi=72,
        font_path=FONT_PATH,
    )
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        assert len(pdf.pages) == 1


def test_empty_lines_produces_valid_pdf():
    pdf_bytes = build_overlay(
        lines=[],
        page_width_pt=400.0,
        page_height_pt=600.0,
        render_dpi=72,
        font_path=FONT_PATH,
    )
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        assert len(pdf.pages) == 1
