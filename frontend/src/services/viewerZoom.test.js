import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_ZOOM, MIN_ZOOM, anchorCorrection, clampZoom, fitSize, fractionAlong, frameHeight, stepZoom, wheelZoom } from './viewerZoom.js'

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
