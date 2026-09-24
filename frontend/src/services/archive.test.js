import { test } from 'node:test'
import assert from 'node:assert/strict'
import { searchPages, previewArchive, getDocument } from './archive.js'

test('unified search finds page text and metadata, with archive context', () => {
  const text = searchPages({ q: 'rainy season' })
  assert.ok(text.total > 0)
  assert.ok(text.items.every(page => page.text.includes('rainy season') && page.file && page.document))
  assert.equal(searchPages({ q: 'DSC_0205' }).items[0].id, 'sample-5')
})
test('filters, dates, ordering, pagination and no results', () => {
  const result = searchPages({ file: 'T 70/31', from: '1765', to: '1768', sort: 'newest' })
  assert.ok(result.total > 0)
  assert.ok(result.items.every(page => page.file === 'T 70/31' && page.year_from >= 1765 && page.year_from <= 1768))
  assert.ok(result.items.every((page, index, items) => !index || items[index - 1].year_from >= page.year_from))
  const first = searchPages({ page: 1 }), second = searchPages({ page: 2 })
  assert.equal(first.items.length, 6)
  assert.ok(second.items.every(page => !first.items.some(item => item.id === page.id)))
  assert.equal(searchPages({ q: 'unfindable phrase' }).total, 0)
})
test('page navigation cannot cross document boundaries', () => {
  const first = previewArchive.getPage('sample-1'), last = previewArchive.getPage('sample-12')
  assert.equal(previewArchive.getAdjacentPage(first, -1), undefined)
  assert.equal(previewArchive.getAdjacentPage(last, 1), undefined)
  assert.equal(previewArchive.getAdjacentPage(first, 1).position, 2)
})
test('live document failures are surfaced, never replaced with preview data', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async () => ({ ok: false, status: 404 })
  try { await assert.rejects(() => getDocument(99), /Document not found/) }
  finally { globalThis.fetch = original }
})
