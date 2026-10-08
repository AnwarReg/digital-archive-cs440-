import { test } from 'node:test'
import assert from 'node:assert/strict'
import { archiveApi } from './archiveApi.js'

test('listDocuments sends only supported params and preserves abort signal', async () => {
  const original = globalThis.fetch
  const controller = new AbortController()
  globalThis.fetch = async (url, options) => {
    const parsed = new URL(url, 'http://localhost')
    assert.equal(parsed.pathname, '/api/documents')
    assert.equal(parsed.searchParams.get('q'), 'Cape Coast')
    assert.equal(parsed.searchParams.get('page'), '2')
    assert.equal(parsed.searchParams.get('page_size'), '6')
    // Route state must never reach the API as a filter.
    assert.equal(parsed.searchParams.has('view'), false)
    assert.equal(parsed.searchParams.has('id'), false)
    assert.equal(options.signal, controller.signal)
    return { ok: true, json: async () => ({ items: [], total: 0, page: 2, page_size: 6 }) }
  }
  try {
    await archiveApi.listDocuments(
      { q: 'Cape Coast', page: 2, page_size: 6, view: 'browse', id: '12' },
      { signal: controller.signal },
    )
  } finally { globalThis.fetch = original }
})

test('an empty search term is omitted rather than sent as a blank filter', async () => {
  const original = globalThis.fetch
  let requested
  globalThis.fetch = async url => { requested = url; return { ok: true, json: async () => ({ items: [], total: 0, page: 1, page_size: 6 }) } }
  try {
    await archiveApi.listDocuments({ q: '', page: 1, page_size: 6 })
    assert.equal(requested, '/api/documents?page=1&page_size=6')
  } finally { globalThis.fetch = original }
})

test('filter and viewer calls use their endpoints and retain server navigation', async () => {
  const original = globalThis.fetch
  const paths = []
  const detail = { id: 'page/2', previousPageId: 'page/1', nextPageId: null }
  globalThis.fetch = async url => { paths.push(url); return { ok: true, json: async () => detail } }
  try {
    await archiveApi.getFilters()
    assert.deepEqual(await archiveApi.getPage('page/2'), detail)
    assert.deepEqual(paths, ['/api/filters', '/api/pages/page%2F2'])
  } finally { globalThis.fetch = original }
})

test('unavailable, invalid, missing and network responses reject without preview fallback', async () => {
  const original = globalThis.fetch
  try {
    for (const status of [501, 422, 404, 401, 500]) {
      globalThis.fetch = async () => ({ ok: false, status })
      await assert.rejects(archiveApi.getPage('missing'), error => error.status === status)
    }
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch') }
    await assert.rejects(archiveApi.listDocuments(), /server is unavailable/)
    globalThis.fetch = async () => { throw new DOMException('Aborted', 'AbortError') }
    await assert.rejects(archiveApi.listDocuments(), error => error.name === 'AbortError')
  } finally { globalThis.fetch = original }
})
