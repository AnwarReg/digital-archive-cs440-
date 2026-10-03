import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request, setTokenGetter } from './api.js'

// Tokens are refreshed through Clerk's getter and never appear in request URLs.
test('JSON and image requests attach fresh bearer tokens', async () => {
  const original = globalThis.fetch
  let count = 0
  setTokenGetter(async () => `session-${++count}`)
  globalThis.fetch = async (url, options) => {
    assert.equal(url.includes('session-'), false)
    assert.equal(options.headers.Authorization, `Bearer session-${count}`)
    return { ok: true, json: async () => ({ ok: true }), blob: async () => new Blob(['image']) }
  }
  try {
    assert.deepEqual(await request('/auth/me'), { ok: true })
    assert.ok(await request('/pages/1/image', { blob: true }) instanceof Blob)
    assert.equal(count, 2)
  } finally { globalThis.fetch = original; setTokenGetter(async () => null) }
})
