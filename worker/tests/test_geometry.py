import pytest
from app.pipeline.geometry import (
    scale, img_x_to_pt, img_y_to_pt, bbox_to_pts,
    line_font_size, line_baseline_y,
)


def test_scale_300dpi():
    assert abs(scale(300) - 0.24) < 1e-9


def test_scale_72dpi():
    assert abs(scale(72) - 1.0) < 1e-9


def test_img_x_to_pt_zero_origin():
    # 100px at 300 DPI = 100 * 0.24 = 24pt
    assert abs(img_x_to_pt(100, 300) - 24.0) < 0.01


def test_img_x_to_pt_nonzero_mediabox():
    # mb_x0=10: 10 + 100*0.24 = 34pt
    assert abs(img_x_to_pt(100, 300, mb_x0=10.0) - 34.0) < 0.01


def test_img_y_to_pt_top_of_page():
    # y_px=0 (top of image) → top of PDF = page_height_pt
    # At 300 DPI, page_h=792: 0 + 792 - 0*0.24 = 792pt
    assert abs(img_y_to_pt(0, 792.0, 300) - 792.0) < 0.01


def test_img_y_to_pt_bottom_of_page():
    # y_px = 792/0.24 = 3300px → 0 + 792 - 3300*0.24 = 0pt
    assert abs(img_y_to_pt(3300, 792.0, 300) - 0.0) < 0.01


def test_img_y_to_pt_nonzero_mediabox():
    # mb_y0=10: 10 + 792 - 0*0.24 = 802pt
    assert abs(img_y_to_pt(0, 792.0, 300, mb_y0=10.0) - 802.0) < 0.01


def test_bbox_to_pts_ordering():
    # Returns (x0, y_bottom, x1, y_top) where y_bottom < y_top
    x0, yb, x1, yt = bbox_to_pts((100, 200, 400, 280), 612.0, 792.0, 300)
    assert x0 < x1
    assert yb < yt  # PDF: bottom < top


def test_bbox_to_pts_values():
    s = 72.0 / 300
    # bbox (100, 200, 400, 280), page_h=792
    x0, yb, x1, yt = bbox_to_pts((100, 200, 400, 280), 612.0, 792.0, 300)
    assert abs(x0 - 100 * s) < 0.01
    assert abs(x1 - 400 * s) < 0.01
    assert abs(yt - (792 - 200 * s)) < 0.01   # y_top from top of box (y=200)
    assert abs(yb - (792 - 280 * s)) < 0.01   # y_bottom from bottom of box (y=280)


def test_line_font_size():
    # line height = 280-200 = 80px; at 300 DPI = 80*0.24 = 19.2pt; * 0.75 = 14.4pt
    fs = line_font_size((100, 200, 400, 280), 300)
    assert abs(fs - 14.4) < 0.01


def test_line_baseline_y():
    # height=80px, line_h_pt=19.2, baseline = bottom - 0.2*height
    # bottom in img: y=280. baseline_img = 280 - 0.2*80 = 264px
    # baseline_pt = 792 - 264*0.24 = 792 - 63.36 = 728.64pt
    bl = line_baseline_y((100, 200, 400, 280), 792.0, 300)
    assert abs(bl - 728.64) < 0.01
