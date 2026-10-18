// Zoom arithmetic for the scan viewer. Pure functions, so they run under node --test.

export const MIN_ZOOM = 1
// Scans are about 6000 px wide; 500% of the fitted size is enough to read single words.
export const MAX_ZOOM = 5
export const ZOOM_STEPS = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5]
// Double-click jumps straight to a reading zoom, and back.
export const DOUBLE_CLICK_ZOOM = 2.5

export const clampZoom = zoom => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))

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
