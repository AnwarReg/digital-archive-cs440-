import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildDocumentPayload, parseLines } from './documentForm.js'
import { setTokenGetter } from './api.js'
import { documentsApi } from './documentsApi.js'

test('authors and subjects are one per line, trimmed, blank lines and repeats dropped', () => {
  assert.deepEqual(parseLines('Smith, John\n  Governor B \n\nSmith, John\n'), ['Smith, John', 'Governor B'])
  assert.deepEqual(parseLines(''), [])
})

test('a complete form becomes the create payload', () => {
  assert.deepEqual(buildDocumentPayload({ reference: '  T 70/30 ', authors: 'Merchant A', subjects: 'trade\nforts', year_from: '1750', year_to: '1780' }), {
    payload: { reference: 'T 70/30', authors: ['Merchant A'], subjects: ['trade', 'forts'], year_from: 1750, year_to: 1780 },
  })
})

test('only the reference is required; empty years are sent as null', () => {
  assert.deepEqual(buildDocumentPayload({ reference: 'T 70/31' }).payload, { reference: 'T 70/31', authors: [], subjects: [], year_from: null, year_to: null })
  assert.deepEqual(buildDocumentPayload({ reference: 'T 70/32', year_to: '1790' }).payload.year_to, 1790)
})

test('missing reference, bad years and reversed ranges are explained before sending', () => {
  assert.match(buildDocumentPayload({ reference: '   ' }).error, /reference/)
  assert.match(buildDocumentPayload({ reference: 'A', year_from: '17.5' }).error, /whole numbers/)
  assert.match(buildDocumentPayload({ reference: 'A', year_from: '0' }).error, /whole numbers/)
  assert.match(buildDocumentPayload({ reference: 'A', year_from: '1780', year_to: '1750' }).error, /end year/)
  assert.equal(buildDocumentPayload({ reference: 'A', year_from: '1750', year_to: '1750' }).error, undefined)
})

test('create posts JSON with the bearer token and explains duplicates and invalid input', async () => {
  const original = globalThis.fetch
  const calls = []
  setTokenGetter(async () => 'session-token')
  globalThis.fetch = async (url, options) => {
    calls.push({ url, ...options })
    if (calls.length === 1) return { ok: true, status: 201, json: async () => ({ id: 12, reference: 'T 70/30' }) }
    return { ok: false, status: calls.length === 2 ? 409 : 422 }
  }
  try {
    assert.deepEqual(await documentsApi.create({ reference: 'T 70/30' }), { id: 12, reference: 'T 70/30' })
    assert.equal(calls[0].url, '/api/documents')
    assert.equal(calls[0].method, 'POST')
    assert.equal(calls[0].headers['Content-Type'], 'application/json')
    assert.equal(calls[0].headers.Authorization, 'Bearer session-token')
    assert.deepEqual(JSON.parse(calls[0].body), { reference: 'T 70/30' })
    await assert.rejects(documentsApi.create({ reference: 'T 70/30' }), error => error.status === 409 && /already exists/.test(error.message))
    await assert.rejects(documentsApi.create({ reference: 'T 70/30' }), error => error.status === 422 && /reference and years/.test(error.message))
  } finally { globalThis.fetch = original; setTokenGetter(async () => null) }
})

test('GET requests still send no body or content type', async () => {
  const original = globalThis.fetch
  let seen
  globalThis.fetch = async (url, options) => { seen = options; return { ok: true, json: async () => ({}) } }
  try {
    await documentsApi.get('3')
    assert.equal(seen.method, 'GET')
    assert.equal('body' in seen, false)
    assert.equal('Content-Type' in seen.headers, false)
  } finally { globalThis.fetch = original }
})
