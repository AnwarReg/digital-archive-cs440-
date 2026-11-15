import io
import tempfile
from pathlib import Path
from collections.abc import Callable

from PIL import Image, ImageOps
from pypdf import PdfReader, PdfWriter

from app.pipeline.engines import OcrEngine
from app.pipeline.hocr import Line
from app.pipeline.normalize import normalize
from app.pipeline.textlayer import build_overlay


def image_to_pdf_bytes(image_path: Path, render_dpi: int) -> tuple[bytes, float, float]:
    """Opens image with Pillow, converts to RGB if needed, saves as PDF.

    Returns (pdf_bytes, width_pt, height_pt) where:
        width_pt = w_px * 72.0 / render_dpi
    """
    with Image.open(image_path) as raw:
        img = ImageOps.exif_transpose(raw)
    if img.mode == 'RGBA':
        img = img.convert('RGB')
    elif img.mode not in ('RGB', 'L'):
        img = img.convert('RGB')
    w_px, h_px = img.size
    buf = io.BytesIO()
    img.save(buf, format='PDF', resolution=render_dpi)
    w_pt = w_px * 72.0 / render_dpi
    h_pt = h_px * 72.0 / render_dpi
    return buf.getvalue(), w_pt, h_pt


def _lines_to_text(lines: list[Line]) -> str:
    """Convert OCR lines to a text string.

    Words are joined respecting space_before; lines separated by newlines.
    """
    parts = []
    for line in lines:
        tokens = []
        for word in line.words:
            if word.space_before and tokens:
                tokens.append(' ')
            tokens.append(word.text)
        parts.append(''.join(tokens))
    return '\n'.join(parts)


def _append_searchable_page(
    writer: PdfWriter, base_bytes: bytes, width_pt: float, height_pt: float,
    lines: list[Line], render_dpi: int, font_path: str, visible: bool,
) -> None:
    overlay_bytes = build_overlay(
        lines=lines,
        page_width_pt=width_pt,
        page_height_pt=height_pt,
        render_dpi=render_dpi,
        font_path=font_path,
        visible=visible,
    )
    # Merge after attaching the base page; newer pypdf requires ownership.
    base_page = PdfReader(io.BytesIO(base_bytes)).pages[0]
    overlay_page = PdfReader(io.BytesIO(overlay_bytes)).pages[0]
    writer.add_page(base_page).merge_page(overlay_page)


def rebuild_pdf(
    image_paths: list[Path], line_sets: list[list[Line]], output_pdf: Path,
    render_dpi: int, font_path: str, visible: bool = False,
    on_page_complete: Callable[[int], None] | None = None,
) -> None:
    """Recreate the PDF in current page order using saved text positions."""
    if len(image_paths) != len(line_sets):
        raise ValueError("Saved OCR line count does not match document pages")
    writer = PdfWriter()
    for page_num, (image_path, lines) in enumerate(zip(image_paths, line_sets, strict=True), start=1):
        base_bytes, width_pt, height_pt = image_to_pdf_bytes(image_path, render_dpi)
        _append_searchable_page(
            writer, base_bytes, width_pt, height_pt,
            lines, render_dpi, font_path, visible,
        )
        if on_page_complete is not None:
            on_page_complete(page_num)
    output_pdf.parent.mkdir(parents=True, exist_ok=True)
    with output_pdf.open('wb') as stream:
        writer.write(stream)


def recognize_image(
    image_path: Path, engine: OcrEngine,
    before_ocr: Callable[[], None] | None = None,
    ocr_region: dict | None = None,
) -> tuple[str, list[Line]]:
    """Recognize one upright page, preserving lines for a later PDF rebuild."""
    # The source may carry an EXIF rotation; the OCR engine sees the same
    # upright pixels that the PDF renderer uses.
    with tempfile.NamedTemporaryFile(suffix='.png', delete=False) as stream:
        corrected_path = Path(stream.name)
    try:
        with Image.open(image_path) as raw:
            with ImageOps.exif_transpose(raw) as upright:
                upright.save(corrected_path, format='PNG')
        if before_ocr is not None:
            before_ocr()
        # The real Gemini engine reads this choice; fixture engines ignore it.
        if hasattr(engine, 'ocr_region'):
            engine.ocr_region = ocr_region
        lines = engine.recognize(corrected_path)
        if before_ocr is not None:
            before_ocr()
    finally:
        corrected_path.unlink(missing_ok=True)

    # Store normalized words with their coordinates so unchanged pages never
    # require a second OCR request merely to rebuild the searchable PDF.
    for line in lines:
        for word in line.words:
            word.text = normalize(word.text)
    return _lines_to_text(lines), lines


def process_images(
    image_paths: list[Path],
    output_pdf: Path,
    output_txt: Path,
    engine: OcrEngine,
    render_dpi: int,
    font_path: str,
    visible: bool = False,
    on_page_complete: Callable[[int, str, list[Line]], None] | None = None,
    before_ocr: Callable[[], None] | None = None,
    ocr_regions: list[dict | None] | None = None,
) -> None:
    """Process a list of images into a searchable multi-page PDF and text file.

    For each image:
      1. Convert to PDF bytes via image_to_pdf_bytes
      2. Run OCR via engine.recognize
      3. Normalize each word's text
      4. Build invisible text overlay via build_overlay
      5. Merge overlay onto image PDF page

    Writes output_pdf (multi-page) and output_txt (lines joined, pages
    separated by blank line).
    """
    writer = PdfWriter()
    txt_pages: list[str] = []
    total = len(image_paths)

    for page_num, image_path in enumerate(image_paths, start=1):
        print(f'[{page_num}/{total}] {image_path.name}')

        print(f'  [1/5] Converting image to PDF base...')
        base_bytes, w_pt, h_pt = image_to_pdf_bytes(image_path, render_dpi)
        print(f'        {w_pt:.0f}x{h_pt:.0f} pt at {render_dpi} dpi')

        print(f'  [2/5] Running OCR recognition...')
        page_text, lines = recognize_image(
            image_path, engine, before_ocr,
            ocr_region=ocr_regions[page_num - 1] if ocr_regions is not None else None,
        )
        print(f'        {len(lines)} line(s) recognized')

        print(f'  [3/5] Normalizing text...')
        print(f'  [4/5] Building text overlay...')
        print(f'  [5/5] Merging overlay onto page...')
        _append_searchable_page(
            writer, base_bytes, w_pt, h_pt, lines, render_dpi, font_path, visible,
        )
        txt_pages.append(page_text)
        # Persist text and progress per page so a long OCR run is observable.
        if on_page_complete is not None:
            on_page_complete(page_num, page_text, lines)
        print(f'        Page {page_num} done.')

    print(f'Writing PDF → {output_pdf}')
    output_pdf.parent.mkdir(parents=True, exist_ok=True)
    with open(output_pdf, 'wb') as f:
        writer.write(f)

    print(f'Writing TXT → {output_txt}')
    output_txt.parent.mkdir(parents=True, exist_ok=True)
    output_txt.write_text('\n\n'.join(txt_pages), encoding='utf-8')
