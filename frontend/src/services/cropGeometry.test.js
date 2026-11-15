import assert from 'node:assert/strict'
import test from 'node:test'
import { moveCropBox } from './cropGeometry.js'

test('crop rectangle moves and resizes without leaving the image', () => {
  const box = { left: 10, top: 20, right: 70, bottom: 80 }
  assert.deepEqual(moveCropBox(box, 'move', 50, -30), { left: 40, top: 0, right: 100, bottom: 60 })
  assert.deepEqual(moveCropBox(box, 'top-left', 15, 10), { left: 25, top: 30, right: 70, bottom: 80 })
  assert.deepEqual(moveCropBox(box, 'bottom-right', -100, -100), { left: 10, top: 20, right: 12, bottom: 22 })
})
