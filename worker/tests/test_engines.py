from pathlib import Path
from types import SimpleNamespace

import pytest
from PIL import Image

from app.pipeline import engines
from app.pipeline.engines import FakeEngine, GeminiEngine

FIXTURE_HOCR = Path(__file__).parent / 'fixtures' / 'sample.hocr'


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
