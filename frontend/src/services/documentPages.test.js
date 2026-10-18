import { test } from 'node:test'
import assert from 'node:assert/strict'
import { orderPages, pageImageUrl, pageLabel, pageSubtitle } from './documentPages.js'

test('pages are shown in reading order regardless of response order', () => {
  const pages = [{ id: 9, position: 3 }, { id: 4, position: 1 }, { id: 7, position: 2 }, { id: 2, position: 2 }]
  assert.deepEqual(orderPages(pages).map(page => page.id), [4, 2, 7, 9])
  assert.deepEqual(pages.map(page => page.id), [9, 4, 7, 2], 'the input array is not mutated')
})

test('page label prefers the archival label and falls back to position', () => {
  assert.equal(pageLabel({ position: 3, page_label: '6-7' }), '6-7')
  assert.equal(pageLabel({ position: 3, page_label: null }), '3')
  assert.equal(pageLabel({ position: 3, page_label: '' }), '3')
})

test('page image URLs target the protected document image route', () => {
  assert.equal(pageImageUrl(12, 5), '/api/documents/12/images/5/file?variant=full')
  assert.equal(pageImageUrl(12, 5, 'thumbnail'), '/api/documents/12/images/5/file?variant=thumbnail')
})

test('the page subtitle names spreads as pages and uses an en dash', () => {
  assert.equal(pageSubtitle({ position: 3, page_label: '6-7' }, 'T 70/30'), 'Pages 6–7 of T 70/30')
  assert.equal(pageSubtitle({ position: 3, page_label: '6 – 7' }, 'T 70/30'), 'Pages 6–7 of T 70/30')
  assert.equal(pageSubtitle({ position: 3, page_label: null }, 'T 70/30'), 'Page 3 of T 70/30')
  assert.equal(pageSubtitle({ position: 3, page_label: 'iv' }, 'T 70/30'), 'Page iv of T 70/30')
})
