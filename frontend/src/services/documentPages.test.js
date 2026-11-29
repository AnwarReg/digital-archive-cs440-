import { test } from 'node:test'
import assert from 'node:assert/strict'
import { exactSearchPhrase, findQuotedPhraseMatch, firstMatchingPage, orderPages, pageImageUrl, pageLabel, pageSubtitle } from './documentPages.js'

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
  assert.equal(pageImageUrl(12, 5, 'full', 'new-image'), '/api/documents/12/images/5/file?variant=full&v=new-image')
})

test('the page subtitle names spreads as pages and uses an en dash', () => {
  assert.equal(pageSubtitle({ position: 3, page_label: '6-7' }, 'T 70/30'), 'Pages 6–7 of T 70/30')
  assert.equal(pageSubtitle({ position: 3, page_label: '6 – 7' }, 'T 70/30'), 'Pages 6–7 of T 70/30')
  assert.equal(pageSubtitle({ position: 3, page_label: null }, 'T 70/30'), 'Page 3 of T 70/30')
  assert.equal(pageSubtitle({ position: 3, page_label: 'iv' }, 'T 70/30'), 'Page iv of T 70/30')
})

test('arriving from a search opens the first page whose text matches it', () => {
  const pages = [
    { ocr_text: null },
    { ocr_text: 'Accounts of goods received at the Fort.' },
    { ocr_text: 'The remainder of the Stores demanded in my former Letter.' },
    { ocr_text: 'Stores and trade goods for the fort.' },
  ]
  assert.equal(firstMatchingPage(pages, 'stores demanded'), 2, 'the whole phrase wins')
  assert.equal(firstMatchingPage(pages, 'fort stores'), 3, 'then a page with every word')
  assert.equal(firstMatchingPage(pages, 'fort ships'), 1, 'then a page with any word')
  assert.equal(firstMatchingPage(pages, '  STORES '), 2, 'case and spacing do not matter')
  assert.equal(firstMatchingPage(pages, 'elephant'), -1)
  assert.equal(firstMatchingPage(pages, ''), -1)
  assert.equal(firstMatchingPage(pages, undefined), -1)
})

test('quoted searches navigate only to a page with the exact phrase', () => {
  const pages = [
    { ocr_text: 'Cape records from the Gold Coast' },
    { ocr_text: 'The ship reached Cape Coast' },
  ]
  assert.equal(exactSearchPhrase(' "Cape Coast" '), 'Cape Coast')
  assert.equal(exactSearchPhrase('Cape Coast'), null)
  assert.equal(firstMatchingPage(pages, '"Cape Coast"'), 1)
  assert.equal(firstMatchingPage([pages[0]], '"Cape Coast"'), -1)
})

test('quoted search opens and highlights a phrase split by OCR punctuation or lines', () => {
  const text = 'The ship reached Cape,\nCoast before Cape Coastline.'
  const pages = [{ ocr_text: 'Cape records from the Coast' }, { ocr_text: text }]
  assert.equal(firstMatchingPage(pages, '"Cape Coast"'), 1)
  const match = findQuotedPhraseMatch(text, 'Cape Coast')
  assert.equal(text.slice(match.index, match.index + match.length), 'Cape,\nCoast')
  assert.equal(findQuotedPhraseMatch('Cape Coastline', 'Cape Coast'), null)
})
