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

test('prepared uploads rotate before crop and split', async () => {
  const calls = []
  const api = {
    rotateImage: async (...args) => calls.push(['rotate', ...args]),
    cropImage: async (...args) => calls.push(['crop', ...args]),
    splitImage: async (...args) => calls.push(['split', ...args]),
  }
  const crop = { left: 0.1, top: 0.1, right: 0.9, bottom: 0.9 }
  await applyPagePreparation(7, 12, { rotation: 90, crop, split: 0.5 }, api)
  assert.deepEqual(calls, [['rotate', 7, 12, 90], ['crop', 7, 12, crop], ['split', 7, 12, 0.5]])
})

test('a left turn sends the supported negative angle to the server', async () => {
  const calls = []
  await applyPagePreparation(7, 12, { rotation: 270 }, { rotateImage: async (...args) => calls.push(args) })
  assert.deepEqual(calls, [[7, 12, -90]])
})

test('a fine left turn is sent as a negative angle', async () => {
  const calls = []
  await applyPagePreparation(7, 12, { rotation: 353 }, { rotateImage: async (...args) => calls.push(args) })
  assert.deepEqual(calls, [[7, 12, -7]])
})
