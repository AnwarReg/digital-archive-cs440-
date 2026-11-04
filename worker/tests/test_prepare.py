from PIL import Image, ImageDraw

from app.pipeline.prepare import page_regions


def _spread() -> Image.Image:
    image = Image.new('RGB', (800, 460), '#202020')
    draw = ImageDraw.Draw(image)
    draw.rectangle((60, 35, 389, 425), fill='#eee7d7')
    draw.rectangle((411, 35, 740, 425), fill='#eee7d7')
    return image


def test_dark_background_and_binding_produce_two_regions():
    regions = page_regions(_spread())
    assert len(regions) == 2
    assert regions[0][0] > 0 and regions[1][2] < 800
    assert 389 <= regions[0][2] == regions[1][0] <= 411
    assert regions[0][1] < 35 and regions[1][3] > 425


def test_single_landscape_page_is_not_split():
    image = Image.new('RGB', (800, 460), '#eee7d7')
    assert page_regions(image) == [(0, 0, 800, 460)]


def test_editor_crop_and_split_override_automatic_detection():
    image = Image.new('RGB', (800, 400), '#eee7d7')
    selection = {'crop': [0.1, 0.05, 0.9, 0.95], 'split_x': 0.5}
    assert page_regions(image, selection) == [
        (80, 20, 400, 380),
        (400, 20, 720, 380),
    ]
