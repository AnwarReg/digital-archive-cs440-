"""textlayer.py — Build a reportlab PDF overlay with positioned invisible text.

This module produces a single-page PDF containing text objects placed to match
hOCR word bounding boxes. Text is rendered invisible (render mode 3) by default,
making it suitable for layering over a scanned image to enable text selection
and search without visual interference.
"""
import io
from pathlib import Path

from reportlab.lib.colors import red
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

from app.pipeline.geometry import img_x_to_pt, line_baseline_y, line_font_size
from app.pipeline.hocr import Line

_REGISTERED_FONTS: set[str] = set()


def _ensure_font(font_path: str) -> str:
    """Register a TTF font with reportlab if not already registered.

    Args:
        font_path: Absolute path to the .ttf font file.

    Returns:
        The font name (stem of the file path) used in reportlab calls.
    """
    font_name = Path(font_path).stem
    if font_name not in _REGISTERED_FONTS:
        pdfmetrics.registerFont(TTFont(font_name, font_path))
        _REGISTERED_FONTS.add(font_name)
    return font_name


def build_overlay(
    lines: list[Line],
    page_width_pt: float,
    page_height_pt: float,
    render_dpi: int,
    font_path: str,
    visible: bool = False,
    mb_x0: float = 0.0,
    mb_y0: float = 0.0,
) -> bytes:
    """Build a single-page PDF with positioned text matching hOCR word bboxes.

    Each word is placed at the exact x coordinate and baseline y derived from
    its pixel bounding box. Horizontal scaling is applied so the text object
    spans the full bbox width, enabling accurate hit-testing and selection.

    Text is rendered invisible (render mode 3) by default. Pass visible=True
    for debugging to draw red filled text instead.

    Args:
        lines: List of Line objects (from hocr.py) containing word bboxes.
        page_width_pt: Output page width in PDF points.
        page_height_pt: Output page height in PDF points.
        render_dpi: DPI at which the source image was rendered (used for
            pixel-to-point conversion via geometry.py).
        font_path: Absolute path to the TTF font file to embed.
        visible: If True, render text as red fill (mode 0) for debug purposes.
        mb_x0: MediaBox x0 offset in points (default 0.0).
        mb_y0: MediaBox y0 offset in points (default 0.0).

    Returns:
        PDF bytes for a single page containing only positioned text objects.
    """
    font_name = _ensure_font(font_path)
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(page_width_pt, page_height_pt))

    if visible:
        c.setFillColor(red)

    render_mode = 0 if visible else 3  # 0=fill, 3=invisible

    for line in lines:
        font_size = line_font_size(line.bbox, render_dpi)
        baseline_y = line_baseline_y(line.bbox, page_height_pt, render_dpi, mb_y0)
        prev_x1: float | None = None

        for word in line.words:
            word_x0 = img_x_to_pt(word.bbox[0], render_dpi, mb_x0)
            word_x1 = img_x_to_pt(word.bbox[2], render_dpi, mb_x0)
            word_width_pt = word_x1 - word_x0

            sw = stringWidth(word.text, font_name, font_size)
            horiz_scale = 100.0 * word_width_pt / sw if sw > 0 else 100.0

            # Emit an inter-word space in the content stream for phrase search
            if word.space_before and prev_x1 is not None:
                t = c.beginText(prev_x1, baseline_y)
                t.setFont(font_name, font_size)
                t.setTextRenderMode(render_mode)
                t.textOut(' ')
                c.drawText(t)

            t = c.beginText(word_x0, baseline_y)
            t.setFont(font_name, font_size)
            t.setHorizScale(horiz_scale)
            t.setTextRenderMode(render_mode)
            t.textOut(word.text)
            c.drawText(t)

            prev_x1 = word_x1

    c.showPage()
    c.save()
    return buf.getvalue()
