import base64
import io
import json
import re
import subprocess
import tempfile
from pathlib import Path
from typing import Protocol, runtime_checkable

from openai import OpenAI
from PIL import Image, ImageDraw, ImageFont, ImageOps

from app.config import settings
from app.pipeline.hocr import Line, Word, parse_hocr
from app.pipeline.prepare import page_regions

_DEFAULT_FIXTURE = (
    Path(__file__).parent.parent.parent / 'tests' / 'fixtures' / 'sample.hocr'
)


@runtime_checkable
class OcrEngine(Protocol):
    def recognize(self, image_path: Path) -> list[Line]: ...


class FakeEngine:
    """Returns lines parsed from a fixture hOCR file; no Kraken required."""

    def __init__(self, fixture_hocr: Path | None = None) -> None:
        self._fixture = fixture_hocr if fixture_hocr is not None else _DEFAULT_FIXTURE

    def recognize(self, image_path: Path) -> list[Line]:  # noqa: ARG002
        return parse_hocr(self._fixture)

    def summarize(self, text: str) -> str:  # noqa: ARG002
        return 'Fixture document summary.'

    def describe(self, text: str) -> tuple[str, list[str]]:  # noqa: ARG002
        return 'Fixture document summary.', ['Cape Coast Castle', 'brandy']


class LineBox(tuple):
    """A line's box (x0, y0, x1, y1) that also carries Kraken's outline of the line, if any."""

    outline: list[list[int]] | None = None

    def __new__(cls, box, outline=None):
        made = super().__new__(cls, box)
        made.outline = outline
        return made


_OUTLINE_TOLERANCE = 4  # pixels: simplified outlines stay this close to Kraken's


def _simplify(points: list[list[int]], tolerance: float = _OUTLINE_TOLERANCE) -> list[list[int]]:
    """Drop outline points that lie within `tolerance` of a straight run (Ramer–Douglas–Peucker).
    Kraken's outlines have ~50 points per line; most are not needed to draw the highlight."""
    if len(points) < 3:
        return points
    (ax, ay), (bx, by) = points[0], points[-1]
    length = ((bx - ax) ** 2 + (by - ay) ** 2) ** 0.5
    def distance(point):
        px, py = point
        if not length:
            return ((px - ax) ** 2 + (py - ay) ** 2) ** 0.5
        return abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / length
    index, farthest = max(((i, distance(point)) for i, point in enumerate(points[1:-1], start=1)), key=lambda item: item[1])
    if farthest <= tolerance:
        return [points[0], points[-1]]
    return _simplify(points[:index + 1], tolerance)[:-1] + _simplify(points[index:], tolerance)


def _outline(boundary: list) -> list[list[int]] | None:
    """Kraken's closed boundary, simplified; split in two so the start and end points are kept."""
    points = [[round(x), round(y)] for x, y in boundary]
    if len(points) < 3:
        return None
    half = len(points) // 2
    return _simplify(points[:half + 1])[:-1] + _simplify(points[half:])


def _segment_image(image_path: Path) -> list[LineBox]:
    """Find line boxes with Kraken's bundled baseline segmenter; each also carries its outline."""
    with tempfile.NamedTemporaryFile(suffix='.json', delete=False) as tmp:
        json_path = Path(tmp.name)

    try:
        # Native segmentation JSON needs no recognition model or OCR pass.
        command = ['kraken', '-n', '-i', str(image_path), str(json_path), 'segment', '-bl']
        result = subprocess.run(command, capture_output=True, text=True)
        if result.returncode != 0:
            raise RuntimeError(f'Kraken segmentation exited with code {result.returncode}')

        data = json.loads(json_path.read_text(encoding='utf-8'))
        boxes = []
        for line in data.get('lines', []):
            boundary = line.get('boundary') or line.get('baseline', [])
            if boundary:
                xs = [point[0] for point in boundary]
                ys = [point[1] for point in boundary]
                outline = _outline(line['boundary']) if line.get('boundary') else None
                boxes.append(LineBox((min(xs), min(ys), max(xs), max(ys)), outline))
        return boxes
    finally:
        json_path.unlink(missing_ok=True)


GEMINI_MODEL = 'google/gemini-2.5-pro'

_DEFAULT_FONT_PATH = str(Path(__file__).parent.parent / 'fonts' / 'DejaVuSans.ttf')

# What the archive is and how its scribes wrote, sent with every page whichever way it is read.
_ARCHIVE_CONTEXT = (
    'These are 18th-century trans-atlantic ledgers, letters, and account books from West African forts like Cape Coast Castle, Anomabu, Dixcove\n'
    "Common 18th-century scribal abbreviations include: yᵉ (the), yᵗ (that), wᵗʰ (with), wᶜʰ (which), pͬ (per), Majᵗʸ (Majesty), Honᵇˡᵉ (Honourable), "
    "D° or d° (ditto), vizᵗ (videlicet / namely), Rec'd (received), Accompt (account), accoᵗ (account) \n"
    "Do not transcribe the long 's' (ſ) as a modern 'f'. (e.g. paſſed is passed, not paffed) \n"
    'Accounting headers and currency columns use these symbols: Pounds: £ or l, Shillings: s, Pence: d, Pence (decimal): d., Guineas: gns, Crowns: crs, '
    'Half-crowns: 2s.6d., Sixpences: 6d., Farthings: ¼d.\n\n'
)

_ANNOTATED_PROMPT = (
    'The image shows a manuscript page with numbered red bounding boxes around detected line regions.\n'
    + _ARCHIVE_CONTEXT +
    'IMPORTANT: Boxes may overlap each other for closely spaced lines. '
    'The red number in the top-left corner of each box is the authoritative identifier for that region. '
    'Use the number label — not the box boundary — to determine which line of text belongs to which region.\n\n'
    'PASS 1 — Transcribe with region numbers:\n'
    '1. For each region that contains a meaningful line of handwriting, output exactly: [N]: transcribed text\n'
    '   where N is the red number label for that region.\n'
    '2. Skip regions containing only scribbles, isolated page numbers, marginal annotations, or non-textual marks.\n'
    '3. Preserve original spelling, punctuation, and capitalisation letter-for-letter.\n'
    '4. One [N]: entry per region — never merge two regions into one entry, never split one region into two entries.\n'
    '5. If a region overlaps a neighbour, transcribe only the line of text whose baseline sits inside that region.\n\n'
    'PASS 2 — Review and fix misreads:\n'
    '6. Re-read your transcription in context of surrounding lines. '
    'If a word is very likely a misread (e.g. a letter confusion like u/n, c/e, f/s, l/i) '
    'that does not fit the surrounding words or sentence meaning, correct it to the most plausible reading.\n'
    '7. Do NOT modernise archaic or period spelling — only fix clear letter-level misreads.\n'
    '8. Keep the [N]: prefix on every line in the final output.\n\n'
    'Output only the final [N]: text lines. No commentary, no blank lines between lines.'
)

_MIN_LINE_HEIGHT = 20  # pixels — filters stray marks and smudges
_MIN_LINE_WIDTH = 100  # pixels — filters isolated page numbers (few digits)


def _filter_small_lines(lines: list[Line]) -> list[Line]:
    """Drop lines whose bbox is too small to be main-body handwriting."""
    kept = []
    for line in lines:
        x0, y0, x1, y1 = line.bbox
        if (y1 - y0) >= _MIN_LINE_HEIGHT and (x1 - x0) >= _MIN_LINE_WIDTH:
            kept.append(line)
    dropped = len(lines) - len(kept)
    if dropped:
        print(f'  [filter] dropped {dropped} small line(s) (page numbers / stray marks)')
    return kept


def _annotate_lines(img: Image.Image, lines: list[Line]) -> Image.Image:
    """Draw numbered red bounding boxes on a copy of the image for Gemini to reference.

    Boxes are drawn as Kraken detected them and may overlap for closely spaced lines.
    The number label in the top-left corner is the authoritative identifier for each region.
    """
    annotated = img.copy().convert('RGB')
    draw = ImageDraw.Draw(annotated)
    try:
        font = ImageFont.truetype(_DEFAULT_FONT_PATH, size=28)
    except Exception:
        font = ImageFont.load_default()
    for i, line in enumerate(lines):
        x0, y0, x1, y1 = line.bbox
        draw.rectangle([x0, y0, x1, y1], outline='red', width=2)
        draw.text((x0 + 4, y0 + 2), str(i + 1), fill='red', font=font)
    return annotated


def _parse_numbered_lines(text: str) -> list[tuple[int, str]]:
    """Parse '[N]: text' lines from model response → list of (0-based index, cleaned text)."""
    results = []
    for raw in text.splitlines():
        m = re.match(r'\[(\d+)\]:\s*(.*)', raw.strip())
        if m:
            idx = int(m.group(1)) - 1
            cleaned = ''.join(ch for ch in m.group(2) if ch >= ' ').strip()
            if cleaned:
                results.append((idx, cleaned))
    return results


def _validate_ocr_output(
    numbered_pairs: list[tuple[int, str]],
    detected_lines: list[Line],
    image_width: int,
    image_height: int,
) -> None:
    """Raise ValueError for structurally broken OCR output before it is saved."""
    n = len(detected_lines)

    # 1. Model returned no [N]: lines despite Kraken finding lines → likely a refusal or junk.
    if n > 0 and len(numbered_pairs) == 0:
        raise ValueError('Model returned no transcribed lines')

    # 2. Duplicate line numbers.
    seen_indices: set[int] = set()
    for idx, _ in numbered_pairs:
        if idx in seen_indices:
            raise ValueError(f'Duplicate line number {idx + 1} in OCR response')
        seen_indices.add(idx)

    # 3. Out-of-range line numbers.
    out_of_range = [idx for idx, _ in numbered_pairs if not (0 <= idx < n)]
    if out_of_range:
        raise ValueError(
            f'Line number(s) {[i + 1 for i in out_of_range]} out of range (detected {n} lines)'
        )

    # 4. Too many missing lines (model transcribed fewer than half of detected lines).
    print(f'  [Gemini] transcribed {len(numbered_pairs)} of {n} detected line(s)')
    if n >= 4 and len(numbered_pairs) < (n + 1) // 2:
        raise ValueError(
            f'Too few lines transcribed: got {len(numbered_pairs)} of {n} detected lines'
        )

    # 5. Line bounding boxes must fall inside image dimensions.
    for idx, _ in numbered_pairs:
        x0, y0, x1, y1 = detected_lines[idx].bbox
        if x0 < 0 or y0 < 0 or x1 > image_width or y1 > image_height:
            raise ValueError(
                f'Line {idx + 1} bbox ({x0},{y0},{x1},{y1}) falls outside image'
                f' ({image_width}x{image_height})'
            )

    # 6. Junk text — every transcribed line is suspiciously short (< 3 characters).
    if numbered_pairs and all(len(text.strip()) < 3 for _, text in numbered_pairs):
        raise ValueError('OCR response appears to be junk (all transcribed lines are too short)')


# Same conventions as the team's hand transcriptions, which the examples follow.
_WHOLE_PAGE_PROMPT = (
    'Transcribe the handwritten text on this manuscript page.\n'
    '- Copy it exactly as written: original spelling, capitals, abbreviations and punctuation. '
    'Do not modernize or correct anything.\n'
    '- One line of output per line of handwriting, in reading order.\n'
    '- Write superscript letters inline and the long s as s.\n'
    '- Write [?] for a word you cannot read.\n'
    'Output only the transcription, with no commentary.'
)
_EXAMPLE_SUFFIXES = ('.jpg', '.jpeg', '.png')


def _jpeg_data_url(img: Image.Image) -> str:
    if img.mode not in ('RGB', 'L'):
        img = img.convert('RGB')
    buf = io.BytesIO()
    img.save(buf, format='JPEG', quality=95)
    return f'data:image/jpeg;base64,{base64.b64encode(buf.getvalue()).decode()}'


def _page_message(img: Image.Image) -> dict:
    return {'role': 'user', 'content': [
        {'type': 'image_url', 'image_url': {'url': _jpeg_data_url(img)}},
        {'type': 'text', 'text': _WHOLE_PAGE_PROMPT},
    ]}


def _notes_section(notes: str | None) -> str:
    return f'\nNotes about this document from the archive editor:\n{notes.strip()}\n\n' if notes and notes.strip() else ''


def _context_message(notes: str | None) -> dict:
    """The archive's general context, plus the editor's notes for this document when given."""
    text = _ARCHIVE_CONTEXT.strip()
    if notes and notes.strip():
        text += '\n\nNotes about this document from the archive editor:\n' + notes.strip()
    return {'role': 'system', 'content': text}


def _document_example_messages(example: tuple[Path, str] | None) -> list[dict]:
    """The document's own example (an image of its handwriting and the exact text), if it has one."""
    if example is None:
        return []
    image_path, text = example
    with Image.open(image_path) as raw:
        return [_page_message(ImageOps.exif_transpose(raw)), {'role': 'assistant', 'content': text.strip()}]


def _example_messages(folder: Path, count: int) -> list[dict]:
    """Earlier pages with their correct transcriptions, shown before the page to read.

    Few-shot examples teach Gemini the team's transcription style; on the first test
    pages they halved its word errors. A missing or empty folder means no examples.
    """
    if count <= 0 or not folder.is_dir():
        return []
    messages = []
    for image_path in sorted(p for p in folder.iterdir() if p.suffix.lower() in _EXAMPLE_SUFFIXES):
        text_path = image_path.with_suffix('.txt')
        if not text_path.exists():
            continue
        with Image.open(image_path) as raw:
            messages.append(_page_message(ImageOps.exif_transpose(raw)))
        messages.append({'role': 'assistant', 'content': text_path.read_text(encoding='utf-8').strip()})
        if len(messages) == 2 * count:
            break
    return messages


def _parse_page_lines(text: str) -> list[str]:
    """One entry per non-empty line of the model's transcription."""
    lines = (''.join(ch for ch in raw if ch >= ' ').strip() for raw in text.splitlines())
    return [line for line in lines if line]


def _align_text_to_boxes(
    texts: list[str], boxes: list[tuple[int, int, int, int]],
) -> list[tuple[int, str]]:
    """Match transcribed lines to Kraken's line boxes, in reading order.

    The model and Kraken rarely agree on the exact number of lines (a stray mark is a
    box, a wrapped line is two), so this is an alignment: each text line goes to one
    box, a box may stay empty, and extra text lines join the box before them. A box is
    expected to hold text in proportion to its width; the cheapest alignment wins.
    Returns (box index, text) pairs, at most one per box.
    """
    if not texts or not boxes:
        return []
    widths = [max(1, x1 - x0) for x0, _, x1, _ in boxes]
    chars_per_pixel = sum(len(t) for t in texts) / sum(widths)
    expected = [w * chars_per_pixel for w in widths]
    n, m = len(texts), len(boxes)
    inf = float('inf')
    # cost[i][j]: best alignment of the first i text lines with the first j boxes.
    cost = [[inf] * (m + 1) for _ in range(n + 1)]
    step = [[''] * (m + 1) for _ in range(n + 1)]
    cost[0][0] = 0.0
    for i in range(n + 1):
        for j in range(m + 1):
            if i and j and cost[i - 1][j - 1] + abs(len(texts[i - 1]) - expected[j - 1]) < cost[i][j]:
                cost[i][j] = cost[i - 1][j - 1] + abs(len(texts[i - 1]) - expected[j - 1])
                step[i][j] = 'match'
            if j and cost[i][j - 1] + expected[j - 1] < cost[i][j]:
                cost[i][j] = cost[i][j - 1] + expected[j - 1]
                step[i][j] = 'empty box'
            if i and j and step[i - 1][j] in ('match', 'join') and cost[i - 1][j] + len(texts[i - 1]) < cost[i][j]:
                cost[i][j] = cost[i - 1][j] + len(texts[i - 1])
                step[i][j] = 'join'
    assigned: dict[int, list[str]] = {}
    i, j = n, m
    while i or j:
        move = step[i][j]
        if move == 'empty box':
            j -= 1
            continue
        assigned.setdefault(j - 1, []).insert(0, texts[i - 1])
        i -= 1
        if move == 'match':
            j -= 1
    return [(box, ' '.join(parts)) for box, parts in sorted(assigned.items())]


def _spread_words_over_boxes(
    texts: list[str], boxes: list[tuple[int, int, int, int]],
) -> list[tuple[int, str]]:
    """Spread the words over the boxes in reading order, each box taking a share of the
    characters in proportion to its width.

    For text that does not follow the page's lines (the examples are transcribed in
    paragraphs, and Gemini copies that), so line-to-box matching has nothing to match.
    Positions are approximate, but every word lands on the page near where it was written.
    """
    words = ' '.join(texts).split()
    if not words or not boxes:
        return []
    widths = [max(1, x1 - x0) for x0, _, x1, _ in boxes]
    total_chars = sum(len(word) + 1 for word in words)
    pairs, start, used, budget = [], 0, 0, 0.0
    for idx, width in enumerate(widths):
        budget += total_chars * width / sum(widths)
        end = start
        # Take words while the running total stays nearer the budget; the last box takes the rest.
        while end < len(words) and (idx == len(widths) - 1 or used + (len(words[end]) + 1) / 2 <= budget):
            used += len(words[end]) + 1
            end += 1
        if end > start:
            pairs.append((idx, ' '.join(words[start:end])))
        start = end
    return pairs


def _place_text(texts: list[str], boxes: list[tuple[int, int, int, int]]) -> list[tuple[int, str]]:
    """Line-by-line answers are matched to boxes; paragraph answers are spread over them."""
    if len(texts) * 10 >= len(boxes) * 6:
        return _align_text_to_boxes(texts, boxes)
    return _spread_words_over_boxes(texts, boxes)


def _split_line_into_words(text: str, line_bbox: tuple[int, int, int, int]) -> list[Word]:
    """Distribute word bboxes proportionally by character count across the line bbox."""
    tokens = text.split()
    if not tokens:
        return []
    x0, y0, x1, y1 = line_bbox
    line_width = x1 - x0
    total_chars = sum(len(t) for t in tokens)
    if total_chars == 0:
        return [Word(text=text, bbox=line_bbox, space_before=False)]

    words: list[Word] = []
    cursor = x0
    for i, token in enumerate(tokens):
        token_width = max(1, int(line_width * len(token) / total_chars))
        word_x1 = min(cursor + token_width, x1)
        words.append(Word(text=token, bbox=(cursor, y0, word_x1, y1), space_before=(i > 0)))
        cursor = word_x1

    # Stretch last word to x1 to avoid rounding gaps
    last = words[-1]
    words[-1] = Word(text=last.text, bbox=(last.bbox[0], y0, x1, y1), space_before=last.space_before)
    return words


def _shifted(line: Line, offset: tuple[int, int]) -> Line:
    """Move a line found on a region crop back onto the full scan, which the PDF and viewer show."""
    dx, dy = offset
    if not dx and not dy:
        return line
    move = lambda box: (box[0] + dx, box[1] + dy, box[2] + dx, box[3] + dy)  # noqa: E731
    outline = [[x + dx, y + dy] for x, y in line.outline] if line.outline else None
    return Line(bbox=move(line.bbox), words=[Word(word.text, move(word.bbox), word.space_before) for word in line.words],
                outline=outline)


_DESCRIBE_PROMPT = (
    'Describe this archival document for a catalogue. Use only information supported by the '
    'transcription; do not infer missing names, dates, places, or events.\n'
    '1. summary: about 200 words.\n'
    '2. keywords: 5 to 10 short keywords a researcher would search for: people, places, ships, '
    'goods and topics named in the text, spelled as in the text where possible.\n'
    'Answer with JSON only: {"summary": "...", "keywords": ["...", "..."]}\n\n'
)
_MAX_KEYWORDS = 10
_MAX_KEYWORD_LENGTH = 60


def _parse_description(content: str) -> tuple[str, list[str]]:
    """The summary and cleaned keywords from the model's JSON answer."""
    match = re.search(r'\{.*\}', content, re.S)
    if not match:
        raise ValueError('Gemini did not answer with a JSON description')
    data = json.loads(match.group(0))
    summary = data.get('summary')
    if not isinstance(summary, str) or not summary.strip():
        raise ValueError('Gemini returned an empty document summary')
    keywords, seen = [], set()
    for keyword in data.get('keywords') or []:
        if not isinstance(keyword, str):
            continue
        keyword = ' '.join(keyword.split()).strip(' .,;')
        if keyword and len(keyword) <= _MAX_KEYWORD_LENGTH and keyword.casefold() not in seen:
            seen.add(keyword.casefold())
            keywords.append(keyword)
    return summary.strip(), keywords[:_MAX_KEYWORDS]


class GeminiEngine:
    """Use Kraken for line boxes and Gemini for the actual transcription."""

    def __init__(self, api_key: str, *, notes: str | None = None, example: tuple[Path, str] | None = None) -> None:
        """`notes` and `example` are what the editor added when creating the document: extra context
        for its pages, and an image of its handwriting with the exact text. Both are optional."""
        self._client = OpenAI(api_key=api_key, base_url='https://openrouter.ai/api/v1')
        self.ocr_region: dict | None = None
        self._notes = notes
        self._example = example
        self._example_cache: list[dict] | None = None

    def summarize(self, text: str) -> str:
        """Create a cautious, short summary from the document's OCR text."""
        response = self._client.chat.completions.create(
            model=GEMINI_MODEL,
            messages=[{
                'role': 'user',
                'content': (
                    'Write an approximately 200-word summary of this archival document. '
                    'Use only information supported by the transcription; do not infer '
                    'missing names, dates, places, or events. Return only the summary.\n\n'
                    f'Transcription:\n{text}'
                ),
            }],
            # Gemini 2.5 Pro always thinks first, and thinking counts against max_tokens:
            # with 500 in total it used ~470 thinking and cut the summary off. Cap the
            # thinking and leave room for ~200 words.
            max_tokens=1500,
            extra_body={'reasoning': {'max_tokens': 512}},
        )
        choice = response.choices[0]
        content = choice.message.content
        if not content or not content.strip():
            raise RuntimeError('Gemini returned an empty document summary')
        if choice.finish_reason == 'length':
            raise RuntimeError('Gemini ran out of tokens before finishing the document summary')
        return content.strip()

    def describe(self, text: str) -> tuple[str, list[str]]:
        """A cautious summary and 5–10 keywords for the document, from one model call."""
        response = self._client.chat.completions.create(
            model=GEMINI_MODEL,
            messages=[{'role': 'user', 'content': _DESCRIBE_PROMPT + f'Transcription:\n{text}'}],
            # Gemini 2.5 Pro thinks first, and thinking counts against max_tokens:
            # cap it so the answer always has room.
            max_tokens=2000,
            extra_body={'reasoning': {'max_tokens': 512}},
        )
        choice = response.choices[0]
        if choice.finish_reason == 'length':
            raise RuntimeError('Gemini ran out of tokens before finishing the document description')
        return _parse_description(choice.message.content or '')

    def _transcribe(self, annotated_img: Image.Image) -> list[tuple[int, str]]:
        if annotated_img.mode not in ('RGB', 'L'):
            annotated_img = annotated_img.convert('RGB')
        buf = io.BytesIO()
        annotated_img.save(buf, format='JPEG', quality=95)
        b64 = base64.b64encode(buf.getvalue()).decode()

        response = self._client.chat.completions.create(
            model=GEMINI_MODEL,
            messages=[{
                'role': 'user',
                'content': [
                    {'type': 'image_url', 'image_url': {'url': f'data:image/jpeg;base64,{b64}'}},
                    {'type': 'text', 'text': _ANNOTATED_PROMPT + _notes_section(self._notes)},
                ],
            }],
        )
        choice = response.choices[0]
        print(f'  [Gemini] finish_reason={choice.finish_reason!r}')
        print(f'  [Gemini] usage={response.usage}')
        content = choice.message.content
        if not content:
            # API responses can contain private transcriptions; never log them.
            raise RuntimeError(
                f'Gemini returned empty content (finish_reason={choice.finish_reason!r})'
            )
        return _parse_numbered_lines(content)

    def _examples(self) -> list[dict]:
        """The document's own example when it has one (same hand), otherwise the shared example pages.
        Loaded once per job, not once per page."""
        if self._example_cache is None:
            self._example_cache = (_document_example_messages(self._example)
                                   or _example_messages(settings.OCR_EXAMPLES_DIR, settings.OCR_EXAMPLE_COUNT))
        return self._example_cache

    def _transcribe_page(self, img: Image.Image) -> list[str]:
        """Gemini reads the clean page after the example pages; returns its text lines."""
        examples = self._examples()
        print(f'  [Gemini] sending page with {len(examples) // 2} example page(s)...')
        response = self._client.chat.completions.create(
            model=GEMINI_MODEL,
            temperature=0,
            messages=[_context_message(self._notes)] + examples + [_page_message(img)],
        )
        choice = response.choices[0]
        print(f'  [Gemini] finish_reason={choice.finish_reason!r}')
        print(f'  [Gemini] usage={response.usage}')
        content = choice.message.content
        if not content:
            # API responses can contain private transcriptions; never log them.
            raise RuntimeError(
                f'Gemini returned empty content (finish_reason={choice.finish_reason!r})'
            )
        return _parse_page_lines(content)

    def _recognize_region(self, image_path: Path, img: Image.Image, offset: tuple[int, int]) -> list[Line]:
        """Read one page region; `offset` is where it sits on the full scan, so saved positions match it."""
        # Kraken detects line geometry only; Gemini supplies every transcribed word.
        print('  [Kraken] running segmentation...')
        lines = _filter_small_lines([Line(bbox=tuple(box), outline=getattr(box, 'outline', None)) for box in _segment_image(image_path)])
        print(f'  [Kraken] {len(lines)} line(s) after filtering')
        if not lines:
            print('  [Kraken] no lines detected — page recorded as blank')
            return []
        if settings.OCR_READING == 'numbered_boxes':
            return self._recognize_numbered_boxes(img, lines, image_path, offset)

        texts = self._transcribe_page(img)
        print(f'  [Gemini] received {len(texts)} line(s) for {len(lines)} detected line(s)')
        if not texts:
            raise ValueError('Model returned no transcribed lines')
        if all(len(text) < 3 for text in texts):
            raise ValueError('OCR response appears to be junk (all transcribed lines are too short)')

        print('  [merge] placing text on Kraken boxes...')
        result = []
        for idx, text in _place_text(texts, [line.bbox for line in lines]):
            words = _split_line_into_words(text, lines[idx].bbox)
            if words:
                result.append(_shifted(Line(bbox=lines[idx].bbox, words=words, outline=lines[idx].outline), offset))
        print(f'  [merge] {len(result)} line(s) ready for PDF layer')
        return result

    def _recognize_numbered_boxes(self, img: Image.Image, lines: list[Line], image_path: Path, offset: tuple[int, int]) -> list[Line]:
        print('  [annotate] drawing numbered bboxes...')
        annotated = _annotate_lines(img, lines)
        # Debug copies are opt-in because annotations contain private pages.
        if settings.OCR_SAVE_DEBUG_IMAGES:
            drawn_path = settings.OUTPUT_DIR / f'drawn_{image_path.name}'
            settings.OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
            annotated.save(str(drawn_path))
            print(f'  [annotate] saved → {drawn_path}')

        print('  [Gemini] sending annotated image to model...')
        numbered_pairs = self._transcribe(annotated)
        print(f'  [Gemini] received {len(numbered_pairs)} transcribed line(s)')

        print('  [validate] checking OCR output structure...')
        _validate_ocr_output(numbered_pairs, lines, img.width, img.height)

        print('  [merge] aligning text with bboxes...')
        result = []
        for idx, text in numbered_pairs:
            if 0 <= idx < len(lines):
                local_box = lines[idx].bbox
                words = _split_line_into_words(text, local_box)
                if words:
                    # Restore coordinates to the full scan before saving OCR
                    # lines; the PDF still displays that original full image.
                    result.append(_shifted(Line(bbox=local_box, words=words, outline=lines[idx].outline), offset))
            else:
                print(f'  [merge] region {idx + 1} out of range (have {len(lines)}), skipping')
        print(f'  [merge] {len(result)} line(s) ready for PDF layer')
        return result

    def recognize(self, image_path: Path) -> list[Line]:
        with Image.open(image_path) as raw:
            img = ImageOps.exif_transpose(raw)
        if self.ocr_region is None and not settings.OCR_PREPARE_PAGES:
            return self._recognize_region(image_path, img, (0, 0))

        # Temporary crops give the model one page at a time. No prepared image
        # is published or substituted for the archive's original scan.
        regions = page_regions(img, self.ocr_region)
        print(f'  [prepare] {len(regions)} OCR region(s) on original image')
        result = []
        with tempfile.TemporaryDirectory(prefix='archive-ocr-') as staging:
            for number, (left, top, right, bottom) in enumerate(regions, start=1):
                cropped = img.crop((left, top, right, bottom))
                path = Path(staging) / f'region-{number}.png'
                cropped.save(path)
                result.extend(self._recognize_region(path, cropped, (left, top)))
        return result
