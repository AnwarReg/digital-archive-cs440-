from pathlib import Path
from app.pipeline.hocr import parse_hocr, Line, Word

FIXTURE = Path(__file__).parent / 'fixtures' / 'sample.hocr'


def test_parses_two_lines():
    lines = parse_hocr(FIXTURE)
    assert len(lines) == 2


def test_first_line_word_texts():
    lines = parse_hocr(FIXTURE)
    texts = [w.text for w in lines[0].words]
    assert texts == ['the', 'quick', 'brown', 'fox']


def test_first_word_no_space_before():
    lines = parse_hocr(FIXTURE)
    assert lines[0].words[0].space_before is False


def test_subsequent_words_space_before():
    lines = parse_hocr(FIXTURE)
    for word in lines[0].words[1:]:
        assert word.space_before is True, f"Expected space_before=True for '{word.text}'"


def test_punctuation_no_space_before():
    lines = parse_hocr(FIXTURE)
    semicolon = lines[1].words[1]
    assert semicolon.text == ';'
    assert semicolon.space_before is False


def test_word_after_punctuation_has_space():
    lines = parse_hocr(FIXTURE)
    # 'and' follows a whitespace span (index 2 in line 2)
    and_word = lines[1].words[2]
    assert and_word.text == 'and'
    assert and_word.space_before is True


def test_line_bbox():
    lines = parse_hocr(FIXTURE)
    assert lines[0].bbox == (100, 200, 1100, 280)


def test_word_bbox():
    lines = parse_hocr(FIXTURE)
    assert lines[0].words[0].bbox == (100, 200, 220, 280)


def test_whitespace_spans_not_emitted_as_words():
    lines = parse_hocr(FIXTURE)
    # Line 1 has 4 words and 3 whitespace spans — whitespace not in words list
    assert len(lines[0].words) == 4
    # Line 2 has 3 non-whitespace tokens (Service, ;, and) and 1 whitespace span
    assert len(lines[1].words) == 3
