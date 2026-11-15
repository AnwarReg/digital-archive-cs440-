import assert from 'node:assert/strict'
import test from 'node:test'
import { suggestPaperCrop } from './ocrCrop.js'

test('suggested crop includes paper but leaves out dark camera background', () => {
  const width = 100
  const height = 60
  const pixels = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = x >= 10 && x <= 90 && y >= 8 && y <= 52 ? 220 : 25
      const index = (y * width + x) * 4
      pixels.set([value, value, value, 255], index)
    }
  }
  const [left, top, right, bottom] = suggestPaperCrop(pixels, width, height)
  assert.ok(left > 0 && left < 0.1)
  assert.ok(top > 0 && top < 8 / height)
  assert.ok(right > 0.9 && right < 1)
  assert.ok(bottom > 52 / height && bottom < 1)
})

test('a scan without a clear paper edge keeps its full image', () => {
  const width = 20
  const height = 20
  const pixels = new Uint8ClampedArray(width * height * 4).fill(220)
  assert.equal(suggestPaperCrop(pixels, width, height), null)
})
