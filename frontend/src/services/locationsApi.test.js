import { test } from 'node:test'
import assert from 'node:assert/strict'
import { locationsApi } from './locationsApi.js'
import { setTokenGetter } from './api.js'

test('place creation uses authenticated JSON POST and returns the new location', async () => {
  const original = globalThis.fetch
  const controller = new AbortController()
  setTokenGetter(async () => 'synthetic-token')
  globalThis.fetch = async (url, options) => {
    assert.equal(url, '/api/locations')
    assert.equal(options.method, 'POST')
    assert.equal(options.headers.Authorization, 'Bearer synthetic-token')
    assert.equal(options.headers['Content-Type'], 'application/json')
    assert.equal(options.signal, controller.signal)
    assert.deepEqual(JSON.parse(options.body), { name: 'Annamaboe' })
    return { ok: true, status: 201, json: async () => ({ id: 7, name: 'Annamaboe' }) }
  }
  try {
    assert.deepEqual(await locationsApi.create({ name: 'Annamaboe' }, { signal: controller.signal }), { id: 7, name: 'Annamaboe' })
  } finally { globalThis.fetch = original; setTokenGetter(async () => null) }
})

test('duplicate names and invalid input get place-specific errors for create and edit', async () => {
  const original = globalThis.fetch
  try {
    for (const [status, message] of [[409, /name already exists/], [422, /place details/]]) {
      globalThis.fetch = async () => ({ ok: false, status })
      await assert.rejects(locationsApi.create({ name: 'Place' }), error => error.status === status && message.test(error.message))
      await assert.rejects(locationsApi.update(7, { name: 'Place' }), error => error.status === status && message.test(error.message))
    }
  } finally { globalThis.fetch = original }
})

test('location deletion accepts an empty 204 response without trying to parse JSON', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async (url, options) => {
    assert.equal(url, '/api/locations/7')
    assert.equal(options.method, 'DELETE')
    assert.equal('body' in options, false)
    return { ok: true, status: 204, json: () => assert.fail('204 has no JSON body') }
  }
  try { assert.equal(await locationsApi.remove(7), null) }
  finally { globalThis.fetch = original }
})

test('photo reorder sends one authenticated JSON PUT with the complete image order', async () => {
  const original = globalThis.fetch
  const controller = new AbortController()
  setTokenGetter(async () => 'synthetic-token')
  globalThis.fetch = async (url, options) => {
    assert.equal(url, '/api/locations/7/images/order')
    assert.equal(options.method, 'PUT')
    assert.equal(options.headers.Authorization, 'Bearer synthetic-token')
    assert.equal(options.headers['Content-Type'], 'application/json')
    assert.equal(options.signal, controller.signal)
    assert.deepEqual(JSON.parse(options.body), { image_ids: [12, 11] })
    return { ok: true, status: 200, json: async () => ({ image_ids: [12, 11] }) }
  }
  try {
    assert.deepEqual(await locationsApi.reorderImages(7, [12, 11], { signal: controller.signal }), { image_ids: [12, 11] })
  } finally { globalThis.fetch = original; setTokenGetter(async () => null) }
})
