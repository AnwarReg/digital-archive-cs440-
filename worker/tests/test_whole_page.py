"""Whole-page reading with example pages. Synthetic pages and a fake client only."""

from types import SimpleNamespace

import pytest
from PIL import Image

from app.pipeline import engines
from app.pipeline.engines import GeminiEngine, _align_text_to_boxes, _example_messages, _parse_page_lines


class FakeClient:
    """Records every request and answers with a fixed transcription."""

    def __init__(self, answer):
        self.requests = []
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))
        self._answer = answer

    def _create(self, **request):
        self.requests.append(request)
        choice = SimpleNamespace(message=SimpleNamespace(content=self._answer), finish_reason='stop')
        return SimpleNamespace(choices=[choice], usage=None)


def page(path, size=(400, 200)):
    Image.new('RGB', size, 'white').save(path)
    return path


@pytest.fixture
def engine_with(tmp_path, monkeypatch):
    monkeypatch.setattr(engines.settings, 'OCR_READING', 'whole_page')
    monkeypatch.setattr(engines.settings, 'OCR_EXAMPLES_DIR', tmp_path / 'examples')

    def make(answer, boxes):
        monkeypatch.setattr(engines, '_segment_image', lambda _path: boxes)
        engine = GeminiEngine('test-key')
        engine._client = FakeClient(answer)
        return engine
    return make


# --- matching text lines to Kraken's boxes -----------------------------------------

def test_one_text_line_per_box_in_order():
    boxes = [(0, 0, 300, 20), (0, 30, 300, 50), (0, 60, 150, 80)]
    texts = ['six barrels of salt and two', 'bolts of cloth for the use', 'of the fort']
    assert _align_text_to_boxes(texts, boxes) == [(0, texts[0]), (1, texts[1]), (2, texts[2])]


def test_a_stray_mark_box_stays_empty():
    boxes = [(0, 0, 300, 20), (0, 25, 20, 40), (0, 50, 300, 70)]   # the middle box is a smudge
    texts = ['six barrels of salt and two', 'bolts of cloth for the use']
    assert _align_text_to_boxes(texts, boxes) == [(0, texts[0]), (2, texts[1])]


def test_an_extra_text_line_joins_the_box_before_it():
    boxes = [(0, 0, 300, 20), (0, 30, 300, 50)]
    texts = ['six barrels of salt', 'and two', 'bolts of cloth for the use']
    assert _align_text_to_boxes(texts, boxes) == [(0, 'six barrels of salt and two'), (1, texts[2])]


def test_nothing_to_align():
    assert _align_text_to_boxes([], [(0, 0, 10, 10)]) == []
    assert _align_text_to_boxes(['text'], []) == []


def test_a_paragraph_is_spread_over_the_lines_by_width():
    boxes = [(0, 0, 200, 20), (0, 30, 200, 50), (0, 60, 100, 80)]
    paragraph = ['aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii jjjj']
    pairs = engines._place_text(paragraph, boxes)
    assert [box for box, _ in pairs] == [0, 1, 2]
    assert ' '.join(text for _, text in pairs) == paragraph[0]           # every word, in order
    assert len(pairs[0][1]) > len(pairs[2][1])                            # the wider line holds more


def test_line_by_line_answers_are_matched_not_spread():
    boxes = [(0, 0, 300, 20), (0, 30, 300, 50)]
    texts = ['six barrels of salt', 'two bolts of cloth']
    assert engines._place_text(texts, boxes) == [(0, texts[0]), (1, texts[1])]


def test_page_lines_drop_blank_lines_and_control_characters():
    assert _parse_page_lines('six barrels\n\n  of salt\x07 \n') == ['six barrels', 'of salt']


# --- example pages ------------------------------------------------------------------

def test_examples_are_pages_with_their_transcriptions(tmp_path):
    for name in ('A', 'B', 'C'):
        page(tmp_path / f'{name}.jpg')
        (tmp_path / f'{name}.txt').write_text(f'text {name}\n')
    page(tmp_path / 'untranscribed.jpg')

    messages = _example_messages(tmp_path, 2)
    assert [m['role'] for m in messages] == ['user', 'assistant', 'user', 'assistant']
    assert [m['content'] for m in messages if m['role'] == 'assistant'] == ['text A', 'text B']


def test_no_examples_without_the_folder_or_with_count_zero(tmp_path):
    assert _example_messages(tmp_path / 'missing', 4) == []
    page(tmp_path / 'A.jpg')
    (tmp_path / 'A.txt').write_text('text')
    assert _example_messages(tmp_path, 0) == []


# --- the engine ----------------------------------------------------------------------

def test_reads_the_clean_page_after_the_examples(tmp_path, engine_with):
    examples = tmp_path / 'examples'
    examples.mkdir()
    page(examples / 'A.jpg')
    (examples / 'A.txt').write_text('an example')
    engine = engine_with('six barrels of salt\nof the fort', [(10, 10, 390, 40), (10, 60, 200, 90)])

    lines = engine.recognize(page(tmp_path / 'page.png'))

    assert [' '.join(w.text for w in line.words) for line in lines] == ['six barrels of salt', 'of the fort']
    assert lines[1].bbox == (10, 60, 200, 90)
    request = engine._client.requests[0]
    assert request['temperature'] == 0
    # The archive's context first, then the example page and its text, then the page to read.
    assert [m['role'] for m in request['messages']] == ['system', 'user', 'assistant', 'user']
    assert 'Cape Coast Castle' in request['messages'][0]['content']


def test_blank_page_skips_the_model(tmp_path, engine_with):
    engine = engine_with('unused', [])
    assert engine.recognize(page(tmp_path / 'page.png')) == []
    assert engine._client.requests == []


@pytest.mark.parametrize('answer', ['\n \n', 'a\nb\n.'])
def test_empty_or_junk_answers_are_rejected(tmp_path, engine_with, answer):
    engine = engine_with(answer, [(10, 10, 390, 40)])
    with pytest.raises((ValueError, RuntimeError)):
        engine.recognize(page(tmp_path / 'page.png'))


# --- the document's own notes and example ----------------------------------------------

def test_document_example_and_notes_replace_the_shared_examples(tmp_path, engine_with):
    shared = tmp_path / 'examples'
    shared.mkdir()
    page(shared / 'A.jpg')
    (shared / 'A.txt').write_text('a shared example')
    engine = engine_with('six barrels of salt', [(10, 10, 390, 40)])
    engine._notes = 'Names: Melvil, Annamaboe'
    engine._example = (page(tmp_path / 'own-hand.jpg'), 'in this writer\'s hand')

    engine.recognize(page(tmp_path / 'page.png'))

    messages = engine._client.requests[0]['messages']
    assert [m['role'] for m in messages] == ['system', 'user', 'assistant', 'user']
    assert 'Names: Melvil, Annamaboe' in messages[0]['content']
    assert messages[2]['content'] == "in this writer's hand"   # the document's example, not the shared one


def test_the_document_example_is_loaded_once_per_job(tmp_path, engine_with, monkeypatch):
    engine = engine_with('six barrels of salt', [(10, 10, 390, 40)])
    engine._example = (page(tmp_path / 'own-hand.jpg'), 'example text')
    loads = []
    real = engines._document_example_messages
    monkeypatch.setattr(engines, '_document_example_messages', lambda example: loads.append(1) or real(example))

    engine.recognize(page(tmp_path / 'one.png'))
    engine.recognize(page(tmp_path / 'two.png'))

    assert len(loads) == 1


def test_numbered_boxes_reading_also_gets_the_notes(tmp_path, engine_with, monkeypatch):
    monkeypatch.setattr(engines.settings, 'OCR_READING', 'numbered_boxes')
    engine = engine_with('[1]: six barrels of salt and two\n[2]: bolts of cloth', [(10, 10, 390, 40), (10, 60, 390, 90)])
    engine._notes = 'Abbreviations: acco.t = account'

    engine.recognize(page(tmp_path / 'page.png'))

    prompt = engine._client.requests[0]['messages'][0]['content'][1]['text']
    assert 'Abbreviations: acco.t = account' in prompt
    assert 'Cape Coast Castle' in prompt


def test_lines_from_a_region_are_moved_onto_the_full_scan():
    line = engines.Line(bbox=(10, 20, 110, 40), words=[engines.Word('salt', (10, 20, 60, 40), False)])
    moved = engines._shifted(line, (500, 7))
    assert moved.bbox == (510, 27, 610, 47)
    assert moved.words[0].bbox == (510, 27, 560, 47)
    assert engines._shifted(line, (0, 0)) is line


# --- document summary ----------------------------------------------------------------

def test_summary_leaves_room_after_thinking():
    engine = GeminiEngine('test-key')
    engine._client = FakeClient('A letter from Cape Coast Castle about the Phoenix.')

    assert engine.summarize('Gentlemen') == 'A letter from Cape Coast Castle about the Phoenix.'
    request = engine._client.requests[0]
    # Thinking counts against max_tokens; it must be capped below the total.
    assert request['extra_body']['reasoning']['max_tokens'] < request['max_tokens']


def test_cut_off_summary_is_not_saved():
    engine = GeminiEngine('test-key')
    engine._client = FakeClient('A letter from Cape')
    engine._client.chat.completions.create = lambda **_: SimpleNamespace(
        choices=[SimpleNamespace(message=SimpleNamespace(content='A letter from Cape'), finish_reason='length')], usage=None)

    with pytest.raises(RuntimeError, match='ran out of tokens'):
        engine.summarize('Gentlemen')
