import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildHomeChapters, chapterIndexAtProgress } from './homeChapters.js'

test('the journey places a writing beside a genuinely linked place and avoids repeats', () => {
  const documents = [
    { id: 1, reference: 'T 70/30', authors: ['A'], subjects: [], locations: ['Annamaboe'] },
    { id: 2, reference: 'T 70/31', locations: ['Annamaboe'] },
  ]
  const places = [{ id: 3, name: 'Annamaboe', modern_name: 'Anomabu' }, { id: 4, name: 'Cape Coast' }]
  const chapters = buildHomeChapters(documents, places)
  assert.deepEqual(chapters.map(chapter => chapter.id), ['document:1', 'place:3', 'document:2', 'place:4'])
  assert.equal(chapters[1].subtitle, 'Today: Anomabu')
  assert.equal(chapters[0].href, '#view=document&id=1')
  assert.equal(chapters[1].href, '#view=location&id=3')
  assert.equal(chapters[1].covers.length, 0)
})

test('empty and place-only collections work, and the featured journey stays bounded', () => {
  assert.deepEqual(buildHomeChapters(), [])
  const places = Array.from({ length: 20 }, (_, id) => ({ id, name: `Place ${id}` }))
  assert.equal(buildHomeChapters([], places).length, 8)
  assert.ok(buildHomeChapters([], places).every(chapter => chapter.kind === 'place'))
})

test('documents retain partial date ranges and protected scan covers', () => {
  const [chapter] = buildHomeChapters([{ id: 1, reference: 'Test', year_to: 1800, thumbnail_url: '/api/documents/1/images/1/file?variant=thumbnail' }])
  assert.deepEqual(chapter.facts, [['Dates', 'Until 1800']])
  assert.equal(chapter.covers[0].src, '/api/documents/1/images/1/file?variant=thumbnail')
})

test('featured place photographs use thumbnails', () => {
  const place = { id: 3, name: 'Coast', thumbnail: '/api/locations/3/images/4/file?variant=thumbnail' }
  const chapters = buildHomeChapters([{ id: 1, reference: 'Test', locations: ['Coast'] }], [place])
  assert.equal(chapters[0].covers[0].src, place.thumbnail)
  assert.equal(chapters[1].covers[0].src, place.thumbnail)
})

test('scroll progression selects one chapter and clamps both ends safely', () => {
  assert.equal(chapterIndexAtProgress(-1, 5), 0)
  assert.equal(chapterIndexAtProgress(.25, 5), 1)
  assert.equal(chapterIndexAtProgress(.5, 5), 2)
  assert.equal(chapterIndexAtProgress(1.5, 5), 4)
  assert.equal(chapterIndexAtProgress(NaN, 5), 0)
  assert.equal(chapterIndexAtProgress(1, 1), 0)
  assert.equal(chapterIndexAtProgress(1, 0), 0)
})
