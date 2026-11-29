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


def _segment_image(image_path: Path) -> list[tuple[int, int, int, int]]:
    """Find line boxes with Kraken's bundled baseline segmenter."""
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
                boxes.append((min(xs), min(ys), max(xs), max(ys)))
        return boxes
    finally:
        json_path.unlink(missing_ok=True)


GEMINI_MODEL = 'google/gemini-2.5-pro'

_DEFAULT_FONT_PATH = str(Path(__file__).parent.parent / 'fonts' / 'DejaVuSans.ttf')

_ANNOTATED_PROMPT = (
    'The image shows a manuscript page with numbered red bounding boxes around detected line regions.\n'
    'These are 18th-century trans-atlantic ledgers, letters, and account books from West African forts like Cape Coast Castle, Anomabu, Dixcove\n'
    "Common 18th-century scribal abbreviations include: yᵉ (the), yᵗ (that), wᵗʰ (with), wᶜʰ (which), pͬ (per), Majᵗʸ (Majesty), Honᵇˡᵉ (Honourable), "
    "D° or d° (ditto), vizᵗ (videlicet / namely), Rec'd (received), Accompt (account), accoᵗ (account) \n"
    "Do not transcribe the long 's' (ſ) as a modern 'f'. (e.g. paſſed is passed, not paffed) \n"
    'Accounting headers and currency columns use these symbols: Pounds: £ or l, Shillings: s, Pence: d, Pence (decimal): d., Guineas: gns, Crowns: crs, '
    'Half-crowns: 2s.6d., Sixpences: 6d., Farthings: ¼d.\n\n'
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

    def __init__(self, api_key: str) -> None:
        self._client = OpenAI(api_key=api_key, base_url='https://openrouter.ai/api/v1')
        self.ocr_region: dict | None = None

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
            max_tokens=500,
        )
        content = response.choices[0].message.content
        if not content or not content.strip():
            raise RuntimeError('Gemini returned an empty document summary')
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
                    {'type': 'text', 'text': _ANNOTATED_PROMPT},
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

    def _recognize_region(self, image_path: Path, img: Image.Image, offset: tuple[int, int]) -> list[Line]:
        # Kraken detects line geometry only; Gemini supplies every transcribed word.
        print('  [Kraken] running segmentation...')
        lines = _filter_small_lines([Line(bbox=box) for box in _segment_image(image_path)])
        print(f'  [Kraken] {len(lines)} line(s) after filtering')
        if not lines:
            print('  [Kraken] no lines detected — page recorded as blank')
            return []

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
                    dx, dy = offset
                    box = (local_box[0] + dx, local_box[1] + dy, local_box[2] + dx, local_box[3] + dy)
                    shifted = [Word(word.text, (word.bbox[0] + dx, word.bbox[1] + dy,
                                                 word.bbox[2] + dx, word.bbox[3] + dy), word.space_before)
                               for word in words]
                    result.append(Line(bbox=box, words=shifted))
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
