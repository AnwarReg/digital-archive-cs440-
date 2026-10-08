from dataclasses import dataclass, field
from pathlib import Path
from lxml import html


@dataclass
class Word:
    text: str
    bbox: tuple[int, int, int, int]
    space_before: bool = False


@dataclass
class Line:
    bbox: tuple[int, int, int, int]
    words: list[Word] = field(default_factory=list)


def _parse_bbox(title: str) -> tuple[int, int, int, int]:
    for part in title.split(';'):
        part = part.strip()
        if part.startswith('bbox '):
            coords = part[5:].split()
            return int(coords[0]), int(coords[1]), int(coords[2]), int(coords[3])
    raise ValueError(f'No bbox found in title attribute: {title!r}')


def parse_hocr(path: Path) -> list[Line]:
    tree = html.parse(str(path))
    root = tree.getroot()

    lines: list[Line] = []
    for line_el in root.iter('span'):
        cls = line_el.get('class', '')
        if 'ocr_line' not in cls:
            continue

        line_bbox = _parse_bbox(line_el.get('title', ''))
        words: list[Word] = []
        pending_space = False

        for word_el in line_el.iter('span'):
            if 'ocrx_word' not in word_el.get('class', ''):
                continue
            raw = (word_el.text_content() or '').strip()
            if not raw:
                # whitespace-only span → signal space before the next real token
                pending_space = True
                continue
            bbox = _parse_bbox(word_el.get('title', ''))
            words.append(Word(text=raw, bbox=bbox, space_before=pending_space))
            pending_space = False

        if words:
            lines.append(Line(bbox=line_bbox, words=words))

    return lines
