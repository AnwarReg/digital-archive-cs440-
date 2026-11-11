import assert from 'node:assert/strict'
import test from 'node:test'
import { applyPagePreparation } from './pagePreparation.js'

test('prepared uploads crop before splitting the saved page', async () => {
  const calls = []
  const api = {
    cropImage: async (...args) => calls.push(['crop', ...args]),
    splitImage: async (...args) => calls.push(['split', ...args]),
  }
  const crop = { left: 0.1, top: 0.1, right: 0.9, bottom: 0.9 }
  await applyPagePreparation(7, 12, { crop, split: 0.5 }, api)
  assert.deepEqual(calls, [['crop', 7, 12, crop], ['split', 7, 12, 0.5]])
})
