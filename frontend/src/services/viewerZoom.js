// Zoom arithmetic for the scan viewer. Pure functions, so they run under node --test.

export const MIN_ZOOM = 1
// Scans are about 6000 px wide; 500% of the fitted size is enough to read single words.
export const MAX_ZOOM = 5
export const ZOOM_STEPS = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5]
// Double-click jumps straight to a reading zoom, and back.
export const DOUBLE_CLICK_ZOOM = 2.5

export const clampZoom = zoom => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))

// The zoom for reading one line: as close as the reading zoom, but never so close that the line's
// start or end is cut off. `line` is [x0, y0, x1, y1] in image pixels; `box` is the viewer's space.
export function lineZoom(line, natural, box, margin = 0.92) {
  const fitted = fitSize(natural, box)
  const lineWidth = line && fitted ? (line[2] - line[0]) / natural.width * fitted.width : 0
  if (!(lineWidth > 0)) return DOUBLE_CLICK_ZOOM
  return clampZoom(Math.min(DOUBLE_CLICK_ZOOM, box.width * margin / lineWidth))
}

// The next button step up (direction > 0) or down from the current zoom, which may sit between steps.
export function stepZoom(zoom, direction) {
  const epsilon = 1e-6
  return direction > 0
    ? ZOOM_STEPS.find(step => step > zoom + epsilon) ?? MAX_ZOOM
    : [...ZOOM_STEPS].reverse().find(step => step < zoom - epsilon) ?? MIN_ZOOM
}

// Ctrl/⌘ + wheel and trackpad pinch (which browsers report as a ctrl-wheel) zoom smoothly.
export const wheelZoom = (zoom, deltaY) => clampZoom(zoom * Math.exp(-deltaY * 0.002))

// The largest size at which the whole image fits the box, keeping its proportions.
export function fitSize(natural, box) {
  if (!natural?.width || !natural?.height || !box?.width || !box?.height) return null
  const scale = Math.min(box.width / natural.width, box.height / natural.height)
  return { width: natural.width * scale, height: natural.height * scale }
}

// Keep the point under the pointer still while zooming. Before zooming, note where the pointer sits as
// a fraction of the image (0–1 across one axis); afterwards, this is how far to scroll so that same
// spot of the image is back under the pointer. Working from the image's own box keeps it exact
// whatever padding or centring surrounds it.
export const fractionAlong = (pointer, start, size) => size > 0 ? Math.min(1, Math.max(0, (pointer - start) / size)) : 0.5
export const anchorCorrection = (fraction, start, size, pointer) => start + fraction * size - pointer

// How tall the viewer should be so the scan fills its width at 100%, within sensible bounds:
// a wide spread gets no empty side bars, and a tall page never pushes the controls off screen.
export function frameHeight(natural, contentWidth, { padding = 0, min = 320, max = Infinity } = {}) {
  if (!natural?.width || !natural?.height || !contentWidth) return null
  return Math.round(Math.min(max, Math.max(min, contentWidth * natural.height / natural.width + padding)))
}

// Pixel box → position on the shown image, as percentages so it follows every zoom level.
export function highlightStyle([x0, y0, x1, y1], natural) {
  const percent = (value, total) => `${Math.min(100, Math.max(0, value / total * 100))}%`
  return { left: percent(x0, natural.width), top: percent(y0, natural.height),
    width: percent(x1 - x0, natural.width), height: percent(y1 - y0, natural.height) }
}

// A line's outline ([[x, y], ...] in image pixels) as SVG polygon points inside its box, for a
// highlight that follows a slanted or curved line. Null when there is no usable outline.
export function outlinePoints(outline, [x0, y0]) {
  if (!Array.isArray(outline) || outline.length < 3) return null
  return outline.map(([x, y]) => `${x - x0},${y - y0}`).join(' ')
}

// A scan clearly wider than tall (a photo of an open book) gets a wider column than a single page.
export const pageShape = natural => natural?.width > natural?.height * 1.05 ? 'wide' : 'tall'

// How far to scroll `container` so that `target`'s centre lands in the container's centre.
// Both are client rectangles; working from rectangles keeps the page itself from scrolling.
export function centreOffset(container, target) {
  return {
    left: target.left + target.width / 2 - (container.left + container.width / 2),
    top: target.top + target.height / 2 - (container.top + container.height / 2),
  }
}

// Whether `target` lies entirely inside `container` (client rectangles).
export const fullyInside = (container, target) => target.left >= container.left && target.right <= container.right &&
  target.top >= container.top && target.bottom <= container.bottom
