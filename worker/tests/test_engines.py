from pathlib import Path
from app.pipeline.engines import FakeEngine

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
