import io
from pathlib import Path

import pdfplumber
import pytest
from PIL import Image

from app.pipeline.build import image_to_pdf_bytes, process_images
from app.pipeline.engines import FakeEngine

FONT_PATH = str(Path(__file__).parent.parent / 'app' / 'fonts' / 'DejaVuSans.ttf')
FIXTURE_HOCR = Path(__file__).parent / 'fixtures' / 'sample.hocr'


def _make_test_image(tmp_path: Path, width: int = 800, height: int = 1200) -> Path:
    tmp_path.mkdir(parents=True, exist_ok=True)
    img_path = tmp_path / 'page.png'
    img = Image.new('RGB', (width, height), color=(240, 240, 230))
    img.save(img_path)
    return img_path


def test_image_to_pdf_bytes_dimensions(tmp_path):
    img_path = _make_test_image(tmp_path, 800, 1200)
    pdf_bytes, w_pt, h_pt = image_to_pdf_bytes(img_path, render_dpi=300)
    # 800/300*72 = 192pt, 1200/300*72 = 288pt
    assert abs(w_pt - 192.0) < 0.5
    assert abs(h_pt - 288.0) < 0.5
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        assert len(pdf.pages) == 1
        assert abs(pdf.pages[0].width - 192.0) < 1.0
        assert abs(pdf.pages[0].height - 288.0) < 1.0


def test_process_images_creates_pdf(tmp_path):
    img_path = _make_test_image(tmp_path)
    out_pdf = tmp_path / 'output.pdf'
    out_txt = tmp_path / 'output.txt'
    engine = FakeEngine(fixture_hocr=FIXTURE_HOCR)

    process_images(
        image_paths=[img_path],
        output_pdf=out_pdf,
        output_txt=out_txt,
        engine=engine,
        render_dpi=300,
        font_path=FONT_PATH,
    )

    assert out_pdf.exists()
    assert out_txt.exists()


def test_process_images_page_count(tmp_path):
    images = [_make_test_image(tmp_path / f'p{i}.png', 800, 1200) for i in range(3)]
    out_pdf = tmp_path / 'output.pdf'
    out_txt = tmp_path / 'output.txt'
    engine = FakeEngine(fixture_hocr=FIXTURE_HOCR)

    process_images(
        image_paths=images,
        output_pdf=out_pdf,
        output_txt=out_txt,
        engine=engine,
        render_dpi=300,
        font_path=FONT_PATH,
    )

    with pdfplumber.open(out_pdf) as pdf:
        assert len(pdf.pages) == 3


def test_process_images_text_file(tmp_path):
    img_path = _make_test_image(tmp_path)
    out_pdf = tmp_path / 'output.pdf'
    out_txt = tmp_path / 'output.txt'
    engine = FakeEngine(fixture_hocr=FIXTURE_HOCR)

    process_images(
        image_paths=[img_path],
        output_pdf=out_pdf,
        output_txt=out_txt,
        engine=engine,
        render_dpi=300,
        font_path=FONT_PATH,
    )

    content = out_txt.read_text(encoding='utf-8')
    assert 'the' in content
    assert 'quick' in content


def test_process_images_text_contains_words_from_fixture(tmp_path):
    img_path = _make_test_image(tmp_path)
    out_pdf = tmp_path / 'output.pdf'
    out_txt = tmp_path / 'output.txt'
    engine = FakeEngine(fixture_hocr=FIXTURE_HOCR)

    process_images(
        image_paths=[img_path],
        output_pdf=out_pdf,
        output_txt=out_txt,
        engine=engine,
        render_dpi=300,
        font_path=FONT_PATH,
    )

    with pdfplumber.open(out_pdf) as pdf:
        extracted = pdf.pages[0].extract_words()
    texts = {w['text'] for w in extracted}
    assert 'the' in texts or 'quick' in texts  # at least one fixture word found
