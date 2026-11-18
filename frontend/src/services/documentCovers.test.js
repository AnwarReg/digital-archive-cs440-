import { test } from 'node:test'
import assert from 'node:assert/strict'
import { documentCoverCandidates } from './documentCovers.js'

test('document cover prioritizes its scan before photographs of linked places', () => {
  const covers = documentCoverCandidates({ reference: 'T 70/30', thumbnail_url: '/api/documents/1/images/2/file?variant=thumbnail', locations: ['Annamaboe'] }, [
    { name: 'Annamaboe', thumbnail: '/api/locations/3/images/4/file?variant=thumbnail' },
    { name: 'Unrelated', thumbnail: '/api/locations/5/images/6/file?variant=thumbnail' },
  ])
  assert.deepEqual(covers.map(cover => [cover.kind, cover.src]), [
    ['scan', '/api/documents/1/images/2/file?variant=thumbnail'],
    ['place', '/api/locations/3/images/4/file?variant=thumbnail'],
  ])
})

test('a document without scans can use its associated place photograph', () => {
  const covers = documentCoverCandidates({ reference: 'T 70/31', thumbnail_url: null, locations: ['Cape Coast'] }, [
    { name: 'Cape Coast', thumbnail: '/api/locations/3/images/4/file?variant=thumbnail' },
  ])
  assert.equal(covers.length, 1)
  assert.equal(covers[0].label, 'Place · Cape Coast')
  assert.match(covers[0].alt, /linked to T 70\/31/)
})

test('missing scans and missing or unrelated place photos produce no invented preview', () => {
  assert.deepEqual(documentCoverCandidates({ reference: 'T 70/32', locations: ['Missing photo'] }, [
    { name: 'Missing photo', thumbnail: null }, { name: 'Unrelated', thumbnail: '/api/locations/1/images/1/file?variant=thumbnail' },
  ]), [])
})


test('large homepage viewer explicitly requests full web images', () => {
  const covers = documentCoverCandidates({ reference: 'T 70/30', thumbnail_url: '/scan?variant=thumbnail&v=scan-2', locations: ['Coast'] }, [
    { name: 'Coast', thumbnail: '/place?variant=thumbnail&v=place-2' },
  ], { fullSize: true })
  assert.deepEqual(covers.map(cover => cover.src), ['/scan?variant=full&v=scan-2', '/place?variant=full&v=place-2'])
})
