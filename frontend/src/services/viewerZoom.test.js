import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DOUBLE_CLICK_ZOOM, MAX_ZOOM, MIN_ZOOM, anchorCorrection, centreOffset, clampZoom, fitSize, fractionAlong, frameHeight, fullyInside, highlightStyle, lineZoom, outlinePoints, pageShape, stepZoom, wheelZoom } from './viewerZoom.js'

test('buttons step through fixed zoom levels and stop at the ends', () => {
  assert.equal(stepZoom(1, +1), 1.25)
  assert.equal(stepZoom(2, +1), 2.5)
  assert.equal(stepZoom(4, +1), 5)
  assert.equal(stepZoom(5, +1), MAX_ZOOM)
  assert.equal(stepZoom(2, -1), 1.5)
  assert.equal(stepZoom(1, -1), MIN_ZOOM)
})

test('a zoom between steps (after a pinch) moves to the neighbouring step', () => {
  assert.equal(stepZoom(1.8, +1), 2)
  assert.equal(stepZoom(1.8, -1), 1.5)
})

test('wheel and pinch zoom smoothly and stay within 100–500%', () => {
  assert.ok(wheelZoom(1, -100) > 1)
  assert.ok(wheelZoom(2, 100) < 2)
  assert.equal(wheelZoom(1, 5000), MIN_ZOOM)
  assert.equal(wheelZoom(4.9, -5000), MAX_ZOOM)
  assert.equal(clampZoom(0.2), 1)
  assert.equal(clampZoom(9), 5)
})

test('a landscape spread fits by width and a portrait page by height', () => {
  assert.deepEqual(fitSize({ width: 6000, height: 4000 }, { width: 900, height: 700 }), { width: 900, height: 600 })
  assert.deepEqual(fitSize({ width: 3000, height: 4000 }, { width: 900, height: 700 }), { width: 525, height: 700 })
  assert.equal(fitSize({ width: 0, height: 0 }, { width: 900, height: 700 }), null)
  assert.equal(fitSize({ width: 10, height: 10 }, null), null)
})

test('zooming keeps the spot under the pointer in place', () => {
  // Image spans 100–700 px; the pointer at 250 px is a quarter of the way across.
  const fraction = fractionAlong(250, 100, 600)
  assert.equal(fraction, 0.25)
  // After 2.5× the image spans 40–1540 px: that quarter-way spot is at 415 px, so scroll 165 px on.
  assert.equal(anchorCorrection(fraction, 40, 1500, 250), 165)
  // Zooming out can mean scrolling back (a negative correction).
  assert.equal(anchorCorrection(0.25, 100, 600, 400), -150)
})

test('a pointer outside the image anchors to its nearest edge, and an unmeasured image to its centre', () => {
  assert.equal(fractionAlong(50, 100, 600), 0)
  assert.equal(fractionAlong(900, 100, 600), 1)
  assert.equal(fractionAlong(300, 100, 0), 0.5)
})

test('the viewer height follows the scan so a spread fills the width', () => {
  // A 3:2 spread in a 1080 px wide viewer with 24 px of frame: 720 + 24.
  assert.equal(frameHeight({ width: 6000, height: 4000 }, 1080, { padding: 24, max: 900 }), 744)
  // A tall portrait page is capped so the controls stay on screen.
  assert.equal(frameHeight({ width: 3000, height: 4000 }, 1080, { padding: 24, max: 800 }), 800)
  // A very wide strip still leaves room for the zoom and page controls.
  assert.equal(frameHeight({ width: 6000, height: 600 }, 1080, { padding: 24, min: 320 }), 320)
  assert.equal(frameHeight(null, 1080), null)
})

test('a text line box is marked at its place on the page, at any zoom', () => {
  assert.deepEqual(highlightStyle([100, 50, 300, 100], { width: 1000, height: 500 }),
    { left: '10%', top: '10%', width: '20%', height: '10%' })
  // A box reaching past the edge stays on the page.
  assert.equal(highlightStyle([-20, 0, 10, 10], { width: 100, height: 100 }).left, '0%')
})

test('an open-book photo is wide and a single page is tall', () => {
  assert.equal(pageShape({ width: 6000, height: 4000 }), 'wide')
  assert.equal(pageShape({ width: 2000, height: 3300 }), 'tall')
  assert.equal(pageShape({ width: 1000, height: 1000 }), 'tall')
  assert.equal(pageShape(null), 'tall')
})

test('centring scrolls by the distance between the two centres', () => {
  const container = { left: 100, top: 50, width: 400, height: 300 }
  assert.deepEqual(centreOffset(container, { left: 500, top: 400, width: 200, height: 20 }), { left: 300, top: 210 })
  assert.deepEqual(centreOffset(container, { left: 250, top: 190, width: 100, height: 20 }), { left: 0, top: 0 })
})

test('a target sticking out of the container is not fully inside', () => {
  const container = { left: 0, top: 0, right: 400, bottom: 300 }
  assert.equal(fullyInside(container, { left: 10, top: 10, right: 390, bottom: 40 }), true)
  assert.equal(fullyInside(container, { left: 10, top: 290, right: 390, bottom: 320 }), false)
})

test('a clicked line is zoomed in on, but never so far that its ends are cut off', () => {
  const natural = { width: 2000, height: 3000 }
  const box = { width: 900, height: 900 }  // the page fits at 600 px wide
  // A full-width line (1800 px of 2000) is 540 px at 100%: 900 * 0.92 / 540 ≈ 1.53.
  assert.equal(lineZoom([100, 0, 1900, 50], natural, box).toFixed(2), '1.53')
  // A short line can use the usual reading zoom.
  assert.equal(lineZoom([100, 0, 500, 50], natural, box), DOUBLE_CLICK_ZOOM)
  // A line wider than the viewer at 100% stays at 100%; no line, or no size yet, keeps the default.
  assert.equal(lineZoom([0, 0, 2000, 50], { width: 2000, height: 600 }, { width: 900, height: 900 }), MIN_ZOOM)
  assert.equal(lineZoom(undefined, natural, box), DOUBLE_CLICK_ZOOM)
  assert.equal(lineZoom([0, 0, 10, 10], null, box), DOUBLE_CLICK_ZOOM)
})

test('a slanted line is outlined inside its box', () => {
  assert.equal(outlinePoints([[100, 160], [400, 100], [400, 130], [100, 190]], [100, 100, 400, 190]), '0,60 300,0 300,30 0,90')
  assert.equal(outlinePoints(null, [0, 0, 1, 1]), null)
  assert.equal(outlinePoints([[1, 2], [3, 4]], [0, 0, 5, 5]), null)
})
