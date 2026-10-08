import base64
import io
import re
import subprocess
import tempfile
from pathlib import Path
from typing import Protocol, runtime_checkable

from openai import OpenAI
from PIL import Image, ImageDraw, ImageFont, ImageOps

from app.config import settings
from app.pipeline.hocr import Line, Word, parse_hocr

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


class KrakenEngine:
    """Runs Kraken CLI (v7.1.1) for real HTR on manuscript page images."""

    def __init__(self, model_path: str) -> None:
        self.model_path = model_path

    def recognize(self, image_path: Path) -> list[Line]:
        """Run Kraken on *image_path* and return parsed lines.

        Invokes the Kraken CLI as a subprocess:
            kraken -h -i <image> <output.hocr> segment -bl ocr -m <model>

        The ``-h`` flag selects hOCR output format.
        ``segment -bl`` uses the neural baseline segmenter.
        ``ocr -m`` passes the HTR model.

        Raises RuntimeError (including captured stderr) on non-zero exit.
        """
        with tempfile.NamedTemporaryFile(suffix='.hocr', delete=False) as tmp:
            hocr_path = Path(tmp.name)

        try:
            cmd = [
                'kraken',
                '-h',
                '-i', str(image_path), str(hocr_path),
                'segment', '-bl',
                'ocr', '-m', self.model_path,
            ]
            print(f'  [Kraken] segmenting {image_path.name}...')
            result = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
            )
            if result.returncode != 0:
                raise RuntimeError(
                    f'Kraken exited with code {result.returncode}.\n'
                    f'stderr: {result.stderr.strip()}'
                )
            lines = parse_hocr(hocr_path)
            print(f'  [Kraken] {len(lines)} raw line(s) detected')
            return lines
        finally:
            hocr_path.unlink(missing_ok=True)


QWEN_MODEL = 'qwen/qwen3-vl-235b-a22b-instruct'
GEMINI_MODEL = 'google/gemini-2.5-pro'

_DEFAULT_FONT_PATH = str(Path(__file__).parent.parent / 'fonts' / 'DejaVuSans.ttf')

_ANNOTATED_PROMPT = (
    'The image shows a manuscript page with numbered red bounding boxes around detected line regions.\n\n'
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


def _merge_bboxes_with_text(kraken_lines: list[Line], text_lines: list[str], label: str) -> list[Line]:
    n_kraken, n_text = len(kraken_lines), len(text_lines)
    if n_kraken != n_text:
        print(f'  [{label}] line count mismatch: Kraken={n_kraken}, text={n_text}.')

    result = []
    for i, kraken_line in enumerate(kraken_lines):
        if i < n_text:
            text = text_lines[i]
        else:
            # Fallback: Kraken's own OCR text for lines Qwen didn't cover
            text = ' '.join(w.text for w in kraken_line.words)
        words = _split_line_into_words(text, kraken_line.bbox)
        if words:
            result.append(Line(bbox=kraken_line.bbox, words=words))
    return result


def _parse_qwen_txt(txt_path: Path) -> dict[str, list[str]]:
    """Parse output_qwen.txt → {image_filename: [line, ...]}."""
    pages: dict[str, list[str]] = {}
    current_key: str | None = None
    current_lines: list[str] = []

    for raw in txt_path.read_text(encoding='utf-8').splitlines():
        if raw.startswith('=== ') and raw.endswith(' ==='):
            if current_key is not None:
                pages[current_key] = [l for l in current_lines if l.strip()]
            current_key = raw[4:-4].strip()
            current_lines = []
        elif current_key is not None:
            current_lines.append(raw)

    if current_key is not None:
        pages[current_key] = [l for l in current_lines if l.strip()]

    return pages


class VisionLLMEngine:
    """Hybrid engine: Kraken for line bboxes, any OpenRouter vision model for text."""

    def __init__(self, kraken_model: str, api_key: str, model: str) -> None:
        self._kraken = KrakenEngine(kraken_model)
        self._client = OpenAI(api_key=api_key, base_url='https://openrouter.ai/api/v1')
        self._model = model

    def _transcribe(self, annotated_img: Image.Image) -> list[tuple[int, str]]:
        if annotated_img.mode not in ('RGB', 'L'):
            annotated_img = annotated_img.convert('RGB')
        buf = io.BytesIO()
        annotated_img.save(buf, format='JPEG', quality=95)
        b64 = base64.b64encode(buf.getvalue()).decode()

        response = self._client.chat.completions.create(
            model=self._model,
            messages=[{
                'role': 'user',
                'content': [
                    {'type': 'image_url', 'image_url': {'url': f'data:image/jpeg;base64,{b64}'}},
                    {'type': 'text', 'text': _ANNOTATED_PROMPT},
                ],
            }],
        )
        choice = response.choices[0]
        print(f'  [{self._model}] finish_reason={choice.finish_reason!r}')
        print(f'  [{self._model}] usage={response.usage}')
        content = choice.message.content
        if not content:
            # API responses can contain private transcriptions; never log them.
            raise RuntimeError(
                f'[{self._model}] returned empty content (finish_reason={choice.finish_reason!r})'
            )
        return _parse_numbered_lines(content)

    def recognize(self, image_path: Path) -> list[Line]:
        with Image.open(image_path) as raw:
            img = ImageOps.exif_transpose(raw)

        print(f'  [Kraken] running segmentation...')
        kraken_lines = _filter_small_lines(self._kraken.recognize(image_path))
        print(f'  [Kraken] {len(kraken_lines)} line(s) after filtering')

        print(f'  [annotate] drawing numbered bboxes...')
        annotated = _annotate_lines(img, kraken_lines)
        # Debug copies are opt-in because annotations contain private pages.
        if settings.OCR_SAVE_DEBUG_IMAGES:
            drawn_path = settings.OUTPUT_DIR / f'drawn_{image_path.name}'
            settings.OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
            annotated.save(str(drawn_path))
            print(f'  [annotate] saved → {drawn_path}')

        print(f'  [{self._model}] sending annotated image to model...')
        numbered_pairs = self._transcribe(annotated)
        print(f'  [{self._model}] received {len(numbered_pairs)} transcribed line(s)')

        print(f'  [merge] aligning text with bboxes...')
        result = []
        for idx, text in numbered_pairs:
            if 0 <= idx < len(kraken_lines):
                words = _split_line_into_words(text, kraken_lines[idx].bbox)
                if words:
                    result.append(Line(bbox=kraken_lines[idx].bbox, words=words))
            else:
                print(f'  [merge] region {idx + 1} out of range (have {len(kraken_lines)}), skipping')
        print(f'  [merge] {len(result)} line(s) ready for PDF layer')
        return result


class QwenEngine(VisionLLMEngine):
    def __init__(self, kraken_model: str, api_key: str) -> None:
        super().__init__(kraken_model, api_key, QWEN_MODEL)


class GeminiEngine(VisionLLMEngine):
    def __init__(self, kraken_model: str, api_key: str) -> None:
        super().__init__(kraken_model, api_key, GEMINI_MODEL)


class CachedTextEngine:
    """Kraken for line bboxes, pre-saved output_qwen.txt for text — no API call."""

    def __init__(self, kraken_model: str, txt_path: Path) -> None:
        self._kraken = KrakenEngine(kraken_model)
        self._cache = _parse_qwen_txt(txt_path)

    def recognize(self, image_path: Path) -> list[Line]:
        kraken_lines = _filter_small_lines(self._kraken.recognize(image_path))
        text_lines = self._cache.get(image_path.name, [])
        if not text_lines:
            print(f'  [CachedTextEngine] no cached text for {image_path.name}, falling back to Kraken text')
            return kraken_lines
        return _merge_bboxes_with_text(kraken_lines, text_lines, 'CachedTextEngine')
