import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from PIL import Image

from app.pipeline import engines
from app.pipeline.engines import FakeEngine, GeminiEngine
from app.pipeline.hocr import lines_from_json, lines_to_json

FIXTURE_HOCR = Path(__file__).parent / 'fixtures' / 'sample.hocr'


@pytest.fixture(autouse=True)
def numbered_box_reading(monkeypatch):
    # These tests cover the numbered-box method; test_whole_page.py covers the default.
    monkeypatch.setattr(engines.settings, 'OCR_READING', 'numbered_boxes')


def test_fake_engine_returns_lines(tmp_path):
    engine = FakeEngine(fixture_hocr=FIXTURE_HOCR)
    fake_image = tmp_path / 'page.png'
    fake_image.write_bytes(b'not a real image')
    lines = engine.recognize(fake_image)
    assert len(lines) == 2


def test_fake_engine_returns_words(tmp_path):
    engine = FakeEngine(fixture_hocr=FIXTURE_HOCR)
    fake_image = tmp_path / 'page.png'
    fake_image.write_bytes(b'')
    lines = engine.recognize(fake_image)
    texts = [w.text for w in lines[0].words]
    assert 'the' in texts
    assert 'quick' in texts


def test_fake_engine_default_fixture(tmp_path):
    # Default fixture is tests/fixtures/sample.hocr relative to package
    # When instantiated with None, it uses the bundled fixture
    engine = FakeEngine()
    fake_image = tmp_path / 'page.png'
    fake_image.write_bytes(b'')
    lines = engine.recognize(fake_image)
    assert len(lines) > 0


def test_segmentation_uses_bundled_model_without_ocr(tmp_path, monkeypatch):
    image = tmp_path / 'page.png'
    Image.new('RGB', (200, 100), 'white').save(image)
    commands = []

    def run(command, **_kwargs):
        # The native Kraken output contains polygons, not recognized words.
        commands.append(command)
        Path(command[4]).write_text(
            '{"lines": [{"boundary": [[10, 20], [110, 20], [110, 50], [10, 50]]}]}',
            encoding='utf-8',
        )
        return SimpleNamespace(returncode=0)

    monkeypatch.setattr(engines.subprocess, 'run', run)
    assert engines._segment_image(image) == [(10, 20, 110, 50)]
    assert commands[0][0:2] == ['kraken', '-n']
    assert commands[0][-2:] == ['segment', '-bl']
    assert 'ocr' not in commands[0]
    assert not list(tmp_path.glob('*.json'))


def test_segmentation_failure_cleans_up_temp_output(tmp_path, monkeypatch):
    image = tmp_path / 'page.png'
    Image.new('RGB', (200, 100), 'white').save(image)
    outputs = []

    def run(command, **_kwargs):
        outputs.append(Path(command[4]))
        return SimpleNamespace(returncode=2)

    monkeypatch.setattr(engines.subprocess, 'run', run)
    with pytest.raises(RuntimeError, match='code 2'):
        engines._segment_image(image)
    assert not outputs[0].exists()


def test_gemini_uses_segmented_boxes_without_debug_file(tmp_path, monkeypatch):
    image = tmp_path / 'page.png'
    Image.new('RGB', (200, 100), 'white').save(image)
    monkeypatch.setattr(engines, '_segment_image', lambda _path: [(10, 20, 150, 55)])
    monkeypatch.setattr(engines.settings, 'OCR_SAVE_DEBUG_IMAGES', False)
    monkeypatch.setattr(engines.settings, 'OUTPUT_DIR', tmp_path / 'debug')
    engine = GeminiEngine('test-key')
    monkeypatch.setattr(engine, '_transcribe', lambda _image: [(0, 'Archive page')])

    lines = engine.recognize(image)

    assert [word.text for word in lines[0].words] == ['Archive', 'page']
    assert not (tmp_path / 'debug').exists()


def test_prepared_spread_restores_line_positions_on_original_scan(tmp_path, monkeypatch):
    from PIL import ImageDraw

    image = tmp_path / 'spread.png'
    scan = Image.new('RGB', (800, 460), '#202020')
    draw = ImageDraw.Draw(scan)
    draw.rectangle((60, 35, 389, 425), fill='#eee7d7')
    draw.rectangle((411, 35, 740, 425), fill='#eee7d7')
    scan.save(image)
    monkeypatch.setattr(engines.settings, 'OCR_PREPARE_PAGES', True)
    monkeypatch.setattr(engines.settings, 'OCR_SAVE_DEBUG_IMAGES', False)
    monkeypatch.setattr(engines, '_segment_image', lambda _path: [(20, 25, 150, 60)])
    engine = GeminiEngine('test-key')
    calls = iter([[(0, 'Left page')], [(0, 'Right page')]])
    monkeypatch.setattr(engine, '_transcribe', lambda _image: next(calls))

    lines = engine.recognize(image)

    assert len(lines) == 2
    assert lines[0].words[0].text == 'Left'
    assert lines[1].words[0].text == 'Right'
    assert lines[0].bbox[0] < 389 < lines[1].bbox[0]
    assert all(0 <= x0 < x1 <= 800 and 0 <= y0 < y1 <= 460 for x0, y0, x1, y1 in [line.bbox for line in lines])

    # Both transcriptions must stay on the one PDF page containing the
    # original spread, even though OCR used two temporary images.
    from pypdf import PdfReader
    from app.pipeline.build import rebuild_pdf

    pdf = tmp_path / 'spread.pdf'
    rebuild_pdf([image], [lines], pdf, 72, engines.settings.FONT_PATH)
    reader = PdfReader(pdf)
    assert len(reader.pages) == 1
    text = reader.pages[0].extract_text()
    assert 'Left page' in ' '.join(text.split()) and 'Right page' in ' '.join(text.split())


# ---------------------------------------------------------------------------
# _validate_ocr_output — structural validation tests
# ---------------------------------------------------------------------------

def _make_image(tmp_path, width=200, height=100):
    p = tmp_path / 'page.png'
    Image.new('RGB', (width, height), 'white').save(p)
    return p


def test_validate_rejects_duplicate_line_numbers(tmp_path, monkeypatch):
    image = _make_image(tmp_path)
    monkeypatch.setattr(engines, '_segment_image', lambda _: [(10, 20, 150, 55), (10, 60, 150, 90)])
    monkeypatch.setattr(engines.settings, 'OCR_SAVE_DEBUG_IMAGES', False)
    engine = GeminiEngine('key')
    monkeypatch.setattr(engine, '_transcribe', lambda _: [(0, 'Line one'), (0, 'Duplicate')])
    with pytest.raises(ValueError, match='Duplicate'):
        engine.recognize(image)


def test_validate_rejects_out_of_range_line_number(tmp_path, monkeypatch):
    image = _make_image(tmp_path)
    # Only 2 lines detected, but model returns index 5 (1-based 6)
    monkeypatch.setattr(engines, '_segment_image', lambda _: [(10, 20, 150, 45), (10, 50, 150, 75)])
    monkeypatch.setattr(engines.settings, 'OCR_SAVE_DEBUG_IMAGES', False)
    engine = GeminiEngine('key')
    monkeypatch.setattr(engine, '_transcribe', lambda _: [(5, 'Text')])
    with pytest.raises(ValueError, match='out of range'):
        engine.recognize(image)


def test_validate_rejects_no_lines_when_kraken_found_some(tmp_path, monkeypatch):
    image = _make_image(tmp_path)
    # Kraken found 3 lines, model returned empty list → likely a refusal
    monkeypatch.setattr(engines, '_segment_image', lambda _: [
        (10, 10, 150, 30), (10, 35, 150, 55), (10, 60, 150, 80),
    ])
    monkeypatch.setattr(engines.settings, 'OCR_SAVE_DEBUG_IMAGES', False)
    engine = GeminiEngine('key')
    monkeypatch.setattr(engine, '_transcribe', lambda _: [])
    with pytest.raises(ValueError, match='no transcribed lines'):
        engine.recognize(image)


def test_validate_rejects_too_few_lines(tmp_path, monkeypatch):
    image = _make_image(tmp_path, width=400, height=300)
    # 8 lines detected, model only returns 1 — fewer than half
    boxes = [(10, i * 30, 380, i * 30 + 25) for i in range(8)]
    monkeypatch.setattr(engines, '_segment_image', lambda _: boxes)
    monkeypatch.setattr(engines.settings, 'OCR_SAVE_DEBUG_IMAGES', False)
    engine = GeminiEngine('key')
    monkeypatch.setattr(engine, '_transcribe', lambda _: [(0, 'Only one line')])
    with pytest.raises(ValueError, match='Too few lines'):
        engine.recognize(image)


def test_validate_rejects_too_few_lines_odd_count(tmp_path, monkeypatch):
    # Regression for floor-division bug: 5 detected lines, 2 transcribed.
    # Ceiling of 5/2 = 3, so 2 < 3 must fail (old n//2 = 2 incorrectly passed).
    image = _make_image(tmp_path, width=400, height=300)
    boxes = [(10, i * 40, 380, i * 40 + 30) for i in range(5)]
    monkeypatch.setattr(engines, '_segment_image', lambda _: boxes)
    monkeypatch.setattr(engines.settings, 'OCR_SAVE_DEBUG_IMAGES', False)
    engine = GeminiEngine('key')
    monkeypatch.setattr(engine, '_transcribe', lambda _: [(0, 'Line one'), (1, 'Line two')])
    with pytest.raises(ValueError, match='Too few lines'):
        engine.recognize(image)


def test_validate_rejects_bbox_outside_image(tmp_path, monkeypatch):
    # Image is 200×100 but the detected line bbox has x1=9999
    image = _make_image(tmp_path, width=200, height=100)
    monkeypatch.setattr(engines, '_segment_image', lambda _: [(10, 20, 9999, 55)])
    monkeypatch.setattr(engines.settings, 'OCR_SAVE_DEBUG_IMAGES', False)
    engine = GeminiEngine('key')
    monkeypatch.setattr(engine, '_transcribe', lambda _: [(0, 'Some text here')])
    with pytest.raises(ValueError, match='falls outside image'):
        engine.recognize(image)


def test_validate_rejects_junk_text(tmp_path, monkeypatch):
    image = _make_image(tmp_path)
    monkeypatch.setattr(engines, '_segment_image', lambda _: [(10, 20, 150, 55), (10, 60, 150, 90)])
    monkeypatch.setattr(engines.settings, 'OCR_SAVE_DEBUG_IMAGES', False)
    engine = GeminiEngine('key')
    # All transcribed texts are single characters — clearly junk
    monkeypatch.setattr(engine, '_transcribe', lambda _: [(0, 'x'), (1, 'y')])
    with pytest.raises(ValueError, match='junk'):
        engine.recognize(image)


def test_validate_accepts_valid_output(tmp_path, monkeypatch):
    image = _make_image(tmp_path)
    monkeypatch.setattr(engines, '_segment_image', lambda _: [(10, 20, 150, 55), (10, 60, 150, 90)])
    monkeypatch.setattr(engines.settings, 'OCR_SAVE_DEBUG_IMAGES', False)
    engine = GeminiEngine('key')
    monkeypatch.setattr(engine, '_transcribe', lambda _: [(0, 'First line text'), (1, 'Second line text')])
    lines = engine.recognize(image)
    assert len(lines) == 2


def test_validate_allows_blank_page_no_kraken_lines(tmp_path, monkeypatch):
    # Kraken found nothing — early return path, no validation called
    image = _make_image(tmp_path)
    monkeypatch.setattr(engines, '_segment_image', lambda _: [])
    monkeypatch.setattr(engines.settings, 'OCR_SAVE_DEBUG_IMAGES', False)
    engine = GeminiEngine('key')
    lines = engine.recognize(image)
    assert lines == []


# --- line outlines for the reader's highlight ------------------------------------------

def test_segmentation_keeps_a_simplified_outline_of_slanted_lines(tmp_path, monkeypatch):
    image = tmp_path / 'page.png'
    Image.new('RGB', (400, 200), 'white').save(image)
    # A line rising to the right: its box is much taller than the line itself.
    top = [[x, 100 - x // 4] for x in range(0, 401, 20)]
    bottom = [[x, 130 - x // 4] for x in range(400, -1, -20)]

    def run(command, **_kwargs):
        Path(command[4]).write_text(json.dumps({'lines': [{'boundary': top + bottom}]}), encoding='utf-8')
        return SimpleNamespace(returncode=0)

    monkeypatch.setattr(engines.subprocess, 'run', run)
    [box] = engines._segment_image(image)

    assert box == (0, 0, 400, 130)
    # Straight runs collapse to their corners; the outline still follows the slant.
    assert box.outline == [[0, 100], [400, 0], [400, 30], [0, 130]]


def test_outline_moves_with_its_region_and_survives_saving():
    line = engines.Line(bbox=(0, 0, 40, 20), words=[engines.Word('salt', (0, 0, 40, 20), False)],
                        outline=[[0, 10], [40, 0], [40, 10], [0, 20]])

    moved = engines._shifted(line, (100, 50))

    assert moved.outline == [[100, 60], [140, 50], [140, 60], [100, 70]]
    assert lines_from_json(lines_to_json([moved]))[0].outline == moved.outline
    # Lines saved before outlines existed still load.
    assert lines_from_json([{'bbox': [0, 0, 1, 1], 'words': []}])[0].outline is None


# --- document summary and keywords ---------------------------------------------------

def _answer(content, finish_reason='stop'):
    requests = []

    def create(**request):
        requests.append(request)
        choice = SimpleNamespace(message=SimpleNamespace(content=content), finish_reason=finish_reason)
        return SimpleNamespace(choices=[choice], usage=None)

    engine = GeminiEngine('test-key')
    engine._client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create)))
    return engine, requests


def test_description_gives_a_summary_and_clean_keywords():
    engine, requests = _answer('```json\n{"summary": " Letters from Cape Coast Castle. ", "keywords": '
                               '["Cape Coast Castle", "cape coast castle", " brandy. ", 7, "", "' + 'x' * 80 + '"]}\n```')

    summary, keywords = engine.describe('Gentlemen')

    assert summary == 'Letters from Cape Coast Castle.'
    assert keywords == ['Cape Coast Castle', 'brandy'], 'duplicates, non-text, empty and over-long keywords are dropped'
    # Thinking counts against max_tokens; it must be capped below the total.
    assert requests[0]['extra_body']['reasoning']['max_tokens'] < requests[0]['max_tokens']


def test_keywords_are_limited_to_ten():
    engine, _ = _answer('{"summary": "A ledger.", "keywords": [' + ', '.join(f'"word {n}"' for n in range(14)) + ']}')
    assert len(engine.describe('text')[1]) == 10


def test_an_unusable_description_is_not_saved():
    for content, reason in (('Just a summary, no JSON.', 'stop'), ('{"summary": "", "keywords": []}', 'stop'),
                            ('{"summary": "Cut', 'length')):
        engine, _ = _answer(content, reason)
        with pytest.raises((ValueError, RuntimeError)):
            engine.describe('text')
