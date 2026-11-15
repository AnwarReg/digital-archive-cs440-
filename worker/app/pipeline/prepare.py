"""Find paper bounds and a clear center gutter without changing the source scan."""

from PIL import Image


Box = tuple[int, int, int, int]


def _preview(image: Image.Image) -> Image.Image:
    # Analyze a small copy so a high-resolution camera scan does not need a
    # second full-size decode merely to find its paper edges.
    sample = image.convert("L")
    sample.thumbnail((512, 512))
    return sample


def _paper_bounds(image: Image.Image) -> Box:
    sample = _preview(image)
    width, height = sample.size
    pixels = sample.load()
    rows = [sum(pixels[x, y] >= 150 for x in range(width)) for y in range(height)]
    cols = [sum(pixels[x, y] >= 150 for y in range(height)) for x in range(width)]
    active_rows = [y for y, count in enumerate(rows) if count >= width * 0.25]
    active_cols = [x for x, count in enumerate(cols) if count >= height * 0.25]
    if not active_rows or not active_cols:
        return (0, 0, image.width, image.height)

    # Keep a little surrounding space so faint strokes near the paper edge
    # remain visible to the segmenter.
    margin_x = max(2, round(width * 0.02))
    margin_y = max(2, round(height * 0.02))
    left = max(0, min(active_cols) - margin_x)
    top = max(0, min(active_rows) - margin_y)
    right = min(width, max(active_cols) + margin_x + 1)
    bottom = min(height, max(active_rows) + margin_y + 1)
    return (
        left * image.width // width,
        top * image.height // height,
        min(image.width, (right * image.width + width - 1) // width),
        min(image.height, (bottom * image.height + height - 1) // height),
    )


def _center_gutter(image: Image.Image) -> int | None:
    if image.width < image.height * 1.25:
        return None
    sample = _preview(image)
    width, height = sample.size
    pixels = sample.load()
    means = [sum(pixels[x, y] for y in range(height)) / height for x in range(width)]
    middle = range(int(width * 0.42), int(width * 0.58))
    if not middle:
        return None
    gutter = min(middle, key=lambda x: means[x])
    left_paper = means[int(width * 0.30)]
    right_paper = means[int(width * 0.70)]
    # Split only when a dark binding is clearly visible between two light
    # pages. A single landscape page otherwise follows the normal OCR path.
    if min(left_paper, right_paper) - means[gutter] < 35:
        return None
    return gutter * image.width // width


def page_regions(image: Image.Image, selection: dict | None = None) -> list[Box]:
    """Return one or two OCR regions in the original upright pixel space."""
    if selection is not None:
        # Editor choices are fractions so preview and OCR image resolutions
        # can differ without moving the selected edges.
        left, top, right, bottom = selection['crop']
        bounds = (int(left * image.width), int(top * image.height),
                  min(image.width, round(right * image.width)),
                  min(image.height, round(bottom * image.height)))
        split = selection['split_x']
        if split is None:
            return [bounds]
        seam = round(split * image.width)
        return [(bounds[0], bounds[1], seam, bounds[3]),
                (seam, bounds[1], bounds[2], bounds[3])]

    bounds = _paper_bounds(image)
    cropped = image.crop(bounds)
    gutter = _center_gutter(cropped)
    if gutter is None:
        return [bounds]
    left, top, right, bottom = bounds
    seam = left + gutter
    if seam <= left or seam >= right:
        return [bounds]
    return [(left, top, seam, bottom), (seam, top, right, bottom)]
