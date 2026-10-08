def scale(render_dpi: int) -> float:
    """Convert render DPI to scale factor (points per pixel)."""
    return 72.0 / render_dpi


def img_x_to_pt(x_px: int, render_dpi: int, mb_x0: float = 0.0) -> float:
    """Convert image x-coordinate (pixels) to PDF points.

    Args:
        x_px: X coordinate in pixels
        render_dpi: Rendering DPI
        mb_x0: MediaBox x0 offset (default 0.0)

    Returns:
        X coordinate in PDF points
    """
    return mb_x0 + x_px * scale(render_dpi)


def img_y_to_pt(
    y_px: int,
    page_height_pt: float,
    render_dpi: int,
    mb_y0: float = 0.0,
) -> float:
    """Convert image y-coordinate (pixels) to PDF points.

    Transforms from hOCR (top-left origin) to PDF (bottom-left origin).

    Args:
        y_px: Y coordinate in pixels (from top)
        page_height_pt: Page height in points
        render_dpi: Rendering DPI
        mb_y0: MediaBox y0 offset (default 0.0)

    Returns:
        Y coordinate in PDF points (from bottom)
    """
    return mb_y0 + page_height_pt - y_px * scale(render_dpi)


def bbox_to_pts(
    bbox: tuple[int, int, int, int],
    page_width_pt: float,
    page_height_pt: float,
    render_dpi: int,
    mb_x0: float = 0.0,
    mb_y0: float = 0.0,
) -> tuple[float, float, float, float]:
    """Convert bounding box from pixels to PDF points.

    Args:
        bbox: Bounding box as (x0, y_top, x1, y_bottom) in pixels
        page_width_pt: Page width in points
        page_height_pt: Page height in points
        render_dpi: Rendering DPI
        mb_x0: MediaBox x0 offset (default 0.0)
        mb_y0: MediaBox y0 offset (default 0.0)

    Returns:
        Bounding box as (x0_pt, y_bottom_pt, x1_pt, y_top_pt) in PDF points.
        Note: y_bottom_pt < y_top_pt (standard PDF coordinate system)
    """
    x0_px, y_top_px, x1_px, y_bot_px = bbox
    x0_pt = img_x_to_pt(x0_px, render_dpi, mb_x0)
    x1_pt = img_x_to_pt(x1_px, render_dpi, mb_x0)
    y_top_pt = img_y_to_pt(y_top_px, page_height_pt, render_dpi, mb_y0)
    y_bot_pt = img_y_to_pt(y_bot_px, page_height_pt, render_dpi, mb_y0)
    return x0_pt, y_bot_pt, x1_pt, y_top_pt


def line_font_size(line_bbox: tuple[int, int, int, int], render_dpi: int) -> float:
    """Calculate font size from line bounding box height.

    Uses 75% of line height as font size (accounts for leading).

    Args:
        line_bbox: Bounding box as (x0, y_top, x1, y_bottom) in pixels
        render_dpi: Rendering DPI

    Returns:
        Font size in points, minimum 1.0
    """
    _, y0_px, _, y1_px = line_bbox
    line_height_pt = (y1_px - y0_px) * scale(render_dpi)
    return max(1.0, 0.75 * line_height_pt)


def line_baseline_y(
    line_bbox: tuple[int, int, int, int],
    page_height_pt: float,
    render_dpi: int,
    mb_y0: float = 0.0,
) -> float:
    """Calculate baseline y-coordinate for a text line.

    Baseline is positioned 20% up from the bottom of the line box.

    Args:
        line_bbox: Bounding box as (x0, y_top, x1, y_bottom) in pixels
        page_height_pt: Page height in points
        render_dpi: Rendering DPI
        mb_y0: MediaBox y0 offset (default 0.0)

    Returns:
        Baseline y-coordinate in PDF points
    """
    _, y0_px, _, y1_px = line_bbox
    line_height_px = y1_px - y0_px
    # Baseline sits 20% up from the bottom of the line box
    baseline_img_y = y1_px - 0.2 * line_height_px
    return img_y_to_pt(baseline_img_y, page_height_pt, render_dpi, mb_y0)
