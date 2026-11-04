import { test } from 'node:test'
import assert from 'node:assert/strict'
import { documentsApi } from './documentsApi.js'
import { setTokenGetter } from './api.js'

test('search and filters use documents endpoint and preserve abort signal', async () => {
  const original = globalThis.fetch
  const controller = new AbortController()
  globalThis.fetch = async (url, options) => {
    const parsed = new URL(url, 'http://localhost')
    assert.equal(parsed.pathname, '/api/documents')
    assert.equal(parsed.searchParams.get('q'), 'Cape Coast')
    assert.equal(parsed.searchParams.get('authors'), 'Merchant A')
    assert.equal(parsed.searchParams.get('year_from'), '1750')
    assert.equal(parsed.searchParams.get('sort'), 'relevance')
    assert.equal(parsed.searchParams.get('page'), '2')
    assert.equal(parsed.searchParams.has('view'), false)
    assert.equal(options.signal, controller.signal)
    return { ok: true, json: async () => ({ items: [], total: 0, page: 2, page_size: 6 }) }
  }
  try {
    await documentsApi.list({ q: 'Cape Coast', authors: ['Merchant A'], year_from: 1750, sort: 'relevance', page: 2, view: 'browse' }, { signal: controller.signal })
  } finally { globalThis.fetch = original }
})

test('document browsing uses the documents endpoint', async () => {
  const original = globalThis.fetch
  const paths = []
  globalThis.fetch = async url => { paths.push(url); return { ok: true, json: async () => ({ items: [], total: 0, page: 2, page_size: 6 }) } }
  try {
    await documentsApi.list({ page: 2, page_size: 6 })
    assert.deepEqual(paths, ['/api/documents?page=2&page_size=6'])
  } finally { globalThis.fetch = original }
})

test('newest-year sort is sent to the documents endpoint', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async url => {
    assert.equal(url, '/api/documents?sort=year_newest')
    return { ok: true, json: async () => ({ items: [], total: 0, page: 1, page_size: 6 }) }
  }
  try { await documentsApi.list({ sort: 'year_newest' }) } finally { globalThis.fetch = original }
})

test('unavailable, invalid, missing and network responses reject without preview fallback', async () => {
  const original = globalThis.fetch
  try {
    for (const status of [501, 422, 404, 401, 500]) {
      globalThis.fetch = async () => ({ ok: false, status })
      await assert.rejects(documentsApi.list(), error => error.status === status)
    }
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch') }
    await assert.rejects(documentsApi.list({ q: 'fort' }), /server is unavailable/)
    globalThis.fetch = async () => { throw new DOMException('Aborted', 'AbortError') }
    await assert.rejects(documentsApi.list({ q: 'fort' }), error => error.name === 'AbortError')
  } finally { globalThis.fetch = original }
})

test('document detail and page list use the document routes with the abort signal', async () => {
  const original = globalThis.fetch
  const controller = new AbortController()
  const seen = []
  globalThis.fetch = async (url, options) => {
    seen.push([url, options.signal === controller.signal])
    return { ok: true, json: async () => ({}) }
  }
  try {
    await documentsApi.get('12', { signal: controller.signal })
    await documentsApi.images('12', { signal: controller.signal })
    assert.deepEqual(seen, [['/api/documents/12', true], ['/api/documents/12/images', true]])
  } finally { globalThis.fetch = original }
})

test('document detail rejects a missing id as not found without calling the server', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async () => { throw new Error('fetch must not be called') }
  try {
    for (const id of [undefined, null, '']) {
      await assert.rejects(documentsApi.get(id), error => error.status === 404)
      await assert.rejects(documentsApi.images(id), error => error.status === 404)
    }
  } finally { globalThis.fetch = original }
})

test('saved page order uses one PUT with the complete image ID order', async () => {
  const original = globalThis.fetch
  const controller = new AbortController()
  globalThis.fetch = async (url, options) => {
    assert.equal(url, '/api/documents/12/images/order')
    assert.equal(options.method, 'PUT')
    assert.deepEqual(JSON.parse(options.body), { image_ids: [5, 2, 9] })
    assert.equal(options.signal, controller.signal)
    return { ok: true, json: async () => [{ id: 5, position: 1 }, { id: 2, position: 2 }, { id: 9, position: 3 }] }
  }
  try {
    const result = await documentsApi.reorderImages('12', [5, 2, 9], { signal: controller.signal })
    assert.deepEqual(result.map(page => page.id), [5, 2, 9])
  } finally { globalThis.fetch = original }
})

test('OCR retry resubmits the document through complete-upload', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async (url, options) => {
    assert.equal(url, '/api/documents/12/complete-upload')
    assert.equal(options.method, 'POST')
    return { ok: true, status: 201, json: async () => ({ status: 'pending', pages_total: 3 }) }
  }
  try {
    assert.deepEqual(await documentsApi.completeUpload('12'), { status: 'pending', pages_total: 3 })
  } finally { globalThis.fetch = original }
})

test('searchable PDF fetches protected bytes with the current Clerk token', async () => {
  const original = globalThis.fetch
  const pdf = new Blob(['%PDF-1.4'], { type: 'application/pdf' })
  setTokenGetter(async () => 'test-session')
  globalThis.fetch = async (url, options) => {
    assert.equal(url, '/api/documents/12/searchable-pdf')
    assert.equal(options.headers.Authorization, 'Bearer test-session')
    return { ok: true, blob: async () => pdf }
  }
  try {
    assert.equal(await documentsApi.searchablePdf('12'), pdf)
  } finally {
    globalThis.fetch = original
    setTokenGetter(async () => null)
  }
})

test('the latest OCR job comes from the ocr-jobs route, and none is null', async () => {
  const original = globalThis.fetch
  const seen = []
  globalThis.fetch = async url => {
    seen.push(url)
    return seen.length === 1 ? { ok: true, json: async () => ({ status: 'processing' }) } : { ok: false, status: 404 }
  }
  try {
    assert.deepEqual(await documentsApi.ocrJob('12'), { status: 'processing' })
    assert.equal(await documentsApi.ocrJob('12'), null)
    assert.deepEqual(seen, ['/api/ocr-jobs/12', '/api/ocr-jobs/12'])
    globalThis.fetch = async () => ({ ok: false, status: 500 })
    await assert.rejects(documentsApi.ocrJob('12'), error => error.status === 500)
  } finally { globalThis.fetch = original }
})

test('the OCR job route is skipped until a document is selected', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async () => { throw new Error('fetch must not be called') }
  try {
    assert.equal(await documentsApi.ocrJob(null), null)
    assert.equal(await documentsApi.ocrJob(''), null)
  } finally { globalThis.fetch = original }
})

test('linking a place sends a numeric location ID to the authenticated association endpoint', async () => {
  const original = globalThis.fetch
  const controller = new AbortController()
  setTokenGetter(async () => 'synthetic-token')
  globalThis.fetch = async (url, options) => {
    assert.equal(url, '/api/documents/12/locations')
    assert.equal(options.method, 'POST')
    assert.equal(options.headers.Authorization, 'Bearer synthetic-token')
    assert.equal(options.headers['Content-Type'], 'application/json')
    assert.equal(options.signal, controller.signal)
    assert.deepEqual(JSON.parse(options.body), { location_id: 7 })
    return { ok: true, status: 201, json: async () => ({ document_id: 12, location_id: 7 }) }
  }
  try {
    assert.deepEqual(await documentsApi.linkLocation(12, 7, { signal: controller.signal }), { document_id: 12, location_id: 7 })
  } finally { globalThis.fetch = original; setTokenGetter(async () => null) }
})

test('an existing link counts as success while missing or invalid parents and access failures remain errors', async () => {
  const original = globalThis.fetch
  try {
    globalThis.fetch = async () => ({ ok: false, status: 409 })
    assert.deepEqual(await documentsApi.linkLocation(12, 7), { document_id: 12, location_id: 7 })
    for (const [status, message] of [[404, /document or place no longer exists/], [422, /could not be linked/], [403, /approved account/]]) {
      globalThis.fetch = async () => ({ ok: false, status })
      await assert.rejects(documentsApi.linkLocation(12, 7), error => error.status === status && message.test(error.message))
    }
  } finally { globalThis.fetch = original }
})
