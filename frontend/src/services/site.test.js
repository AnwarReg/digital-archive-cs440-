import { test } from 'node:test'
import assert from 'node:assert/strict'
import { editorAreaUrl, getSiteConfig, loadSite, updateSite } from './site.js'

test('old editor links are forwarded to the editor area with their details', () => {
  assert.equal(editorAreaUrl('#view=edit&id=3'), '/admin/#view=edit&id=3')
  assert.equal(editorAreaUrl('#view=upload'), '/admin/#view=upload')
  assert.equal(editorAreaUrl('#id=5&view=upload'), '/admin/#id=5&view=upload')
  for (const hash of ['', '#', '#view=document&id=3', '#view=locations', '#view=editor', '#q=view%3Dedit']) assert.equal(editorAreaUrl(hash), null, hash)
})

const original = globalThis.fetch
async function withResponse(respond, check) {
  const calls = []
  globalThis.fetch = async (url, options) => { calls.push([url, options]); return respond() }
  try { await check(calls) } finally { globalThis.fetch = original }
}

test('the public reader opens without sign-in only when the API says public_read is true', async () => {
  await withResponse(() => ({ ok: true, json: async () => ({ public_read: true }) }), async calls => {
    assert.deepEqual(await loadSite(), { public_read: true })
    assert.equal(calls[0][0], '/api/site')
    assert.equal(calls[0][1].headers, undefined, 'No session token is sent')
  })
})

test('anything other than an explicit true keeps the archive private', async () => {
  const answers = [
    () => ({ ok: true, json: async () => ({ public_read: false }) }),
    () => ({ ok: true, json: async () => ({ public_read: 'true' }) }),
    () => ({ ok: true, json: async () => null }),
    () => ({ ok: true, json: async () => { throw new SyntaxError('not JSON') } }),
    () => ({ ok: false, status: 404, json: async () => ({ detail: 'Not Found' }) }),
    () => ({ ok: false, status: 500, json: async () => ({ public_read: true }) }),
    () => { throw new TypeError('Failed to fetch') },
  ]
  for (const respond of answers) {
    await withResponse(respond, async () => assert.deepEqual(await loadSite(), { public_read: false }))
  }
})

test('an aborted request is not mistaken for a private archive', async () => {
  await withResponse(() => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }) }, async () => {
    await assert.rejects(loadSite(), { name: 'AbortError' })
  })
})

test('getSiteConfig fetches /api/site/config and returns the full config', async () => {
  const config = { public_read: true, updated_by: 'editor@example.test', updated_at: '2026-10-27T00:00:00Z' }
  await withResponse(() => ({ ok: true, status: 200, json: async () => config }), async calls => {
    const result = await getSiteConfig()
    assert.equal(calls[0][0], '/api/site/config')
    assert.deepEqual(result, config)
  })
})

test('updateSite sends PATCH /api/site with the given public_read value', async () => {
  const updated = { public_read: true, updated_by: 'editor@example.test', updated_at: '2026-10-27T00:00:00Z' }
  await withResponse(() => ({ ok: true, status: 200, json: async () => updated }), async calls => {
    const result = await updateSite(true)
    assert.equal(calls[0][0], '/api/site')
    assert.equal(calls[0][1].method, 'PATCH')
    assert.deepEqual(JSON.parse(calls[0][1].body), { public_read: true })
    assert.deepEqual(result, updated)
  })
})
