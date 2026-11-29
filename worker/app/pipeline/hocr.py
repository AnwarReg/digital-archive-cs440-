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
    # Kraken's outline of the written line, [[x, y], ...]: it follows slanted and curved lines,
    # which `bbox` cannot. The reader highlights it; the PDF text layer uses `bbox`.
    outline: list[list[int]] | None = None


def lines_to_json(lines: list[Line]) -> list[dict]:
    # JSON arrays preserve the OCR reading order and every box needed for PDF
    # reconstruction. An empty list is a valid page with no recognized words.
    return [
        {
            "bbox": list(line.bbox),
            "words": [
                {"text": word.text, "bbox": list(word.bbox), "space_before": word.space_before}
                for word in line.words
            ],
            **({"outline": [list(point) for point in line.outline]} if line.outline else {}),
        }
        for line in lines
    ]


def lines_from_json(data: list[dict]) -> list[Line]:
    return [
        Line(
            bbox=tuple(line["bbox"]),
            words=[
                Word(
                    text=word["text"],
                    bbox=tuple(word["bbox"]),
                    space_before=word["space_before"],
                )
                for word in line["words"]
            ],
            outline=line.get("outline"),
        )
        for line in data
    ]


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
