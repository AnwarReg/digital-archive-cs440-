import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildPlacePayload, describePlace, filterPlaces, findPlaceByName, linkPlaces, sortPlaces } from './places.js'
import { locationsApi } from './locationsApi.js'
import { documentsApi } from './documentsApi.js'
import { request } from './api.js'

const places = [
  { id: 4, name: 'Annamaboe', kind: 'Fort', region: 'Gold Coast', modern_name: 'Anomabu, Ghana' },
  { id: 3, name: 'Cape Coast Castle', kind: 'Fort', region: 'Gold Coast', modern_name: 'Cape Coast, Ghana' },
  { id: 5, name: 'James Fort', kind: null, region: 'Gold Coast', modern_name: 'Accra, Ghana' },
  { id: 9, name: 'Bristol', kind: 'Port', region: 'England', modern_name: null },
]

test('places are searched by name, modern name or region, case-insensitively', () => {
  assert.deepEqual(filterPlaces(places, 'cape').map(p => p.id), [3])
  assert.deepEqual(filterPlaces(places, 'ACCRA').map(p => p.id), [5])
  assert.deepEqual(filterPlaces(places, 'gold coast').map(p => p.id), [4, 3, 5])
  assert.deepEqual(filterPlaces(places, 'nowhere'), [])
})

test('an empty search lists places by name, without the ones already chosen, up to the limit', () => {
  assert.deepEqual(filterPlaces(places, '').map(p => p.name), ['Annamaboe', 'Bristol', 'Cape Coast Castle', 'James Fort'])
  assert.deepEqual(filterPlaces(places, '', [3, '9']).map(p => p.id), [4, 5])
  assert.equal(filterPlaces(places, '', [], 2).length, 2)
  assert.deepEqual(sortPlaces([{ id: 2, name: 'B' }, { id: 1, name: 'B' }, { id: 3, name: 'A' }]).map(p => p.id), [3, 1, 2])
})

test('a place is described by kind, region and modern name when known', () => {
  assert.equal(describePlace(places[1]), 'Fort · Gold Coast · today Cape Coast, Ghana')
  assert.equal(describePlace(places[3]), 'Port · England')
  assert.equal(describePlace({ name: 'X' }), '')
})

async function withFetch(respond, run) {
  const original = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, options) => { calls.push({ url, ...options }); return respond(url, options, calls.length) }
  try { await run(calls) } finally { globalThis.fetch = original }
}
const ok = (status, body) => ({ ok: true, status, json: async () => body })
const fail = status => ({ ok: false, status })

test('linking posts the location id; an already-linked place counts as linked', () => withFetch(
  (url, options, n) => n === 1 ? ok(201, { document_id: 7, location_id: 3 }) : fail(409),
  async calls => {
    assert.deepEqual(await documentsApi.linkLocation(7, 3), { document_id: 7, location_id: 3 })
    assert.deepEqual(await documentsApi.linkLocation('7', '3'), { document_id: 7, location_id: 3 })
    assert.equal(calls[0].url, '/api/documents/7/locations')
    assert.equal(calls[0].method, 'POST')
    assert.deepEqual(JSON.parse(calls[0].body), { location_id: 3 })
  }))

test('unlinking sends DELETE and reads the empty 204 as null', () => withFetch(
  () => ({ ok: true, status: 204, json: async () => { throw new Error('no body') } }),
  async calls => {
    assert.equal(await documentsApi.unlinkLocation(7, 3), null)
    assert.equal(calls[0].url, '/api/documents/7/locations/3')
    assert.equal(calls[0].method, 'DELETE')
    assert.equal(await request('/anything', { method: 'DELETE' }), null)
  }))

test('a missing document or place is explained', () => withFetch(() => fail(404), async () => {
  await assert.rejects(documentsApi.linkLocation(7, 99), error => error.status === 404 && /no longer exists/.test(error.message))
  await assert.rejects(documentsApi.unlinkLocation(7, 99), error => error.status === 404 && /no longer exists/.test(error.message))
}))

test('linkPlaces reports which places linked and which failed, without throwing', () => withFetch(
  (url, options) => JSON.parse(options.body).location_id === 5 ? fail(404) : ok(201, {}),
  async () => {
    const { linked, failed } = await linkPlaces(7, places.slice(0, 3))
    assert.deepEqual(linked.map(p => p.id), [4, 3])
    assert.equal(failed.length, 1)
    assert.equal(failed[0].place.id, 5)
    assert.match(failed[0].message, /no longer exists/)
  }))

test('a new place needs a name; other fields are optional and blanks become null', () => {
  assert.match(buildPlacePayload({ name: '   ' }).error, /place name/)
  assert.deepEqual(buildPlacePayload({ name: '  Elmina ', kind: 'Castle', region: ' ' }).payload, {
    name: 'Elmina', kind: 'Castle', region: null, modern_name: null, description: null, latitude: null, longitude: null,
  })
})

test('coordinates must be a valid pair or both left empty', () => {
  assert.deepEqual(buildPlacePayload({ name: 'Elmina', latitude: '5.08', longitude: '-1.35' }).payload.latitude, 5.08)
  assert.equal(buildPlacePayload({ name: 'Elmina', latitude: '0', longitude: '0' }).payload.longitude, 0, 'zero is a real coordinate')
  assert.match(buildPlacePayload({ name: 'Elmina', latitude: '5.08' }).error, /both latitude and longitude/)
  assert.match(buildPlacePayload({ name: 'Elmina', latitude: '95', longitude: '0' }).error, /Latitude must be/)
  assert.match(buildPlacePayload({ name: 'Elmina', latitude: '5', longitude: '-181' }).error, /Longitude must be/)
  assert.match(buildPlacePayload({ name: 'Elmina', latitude: 'north', longitude: '1' }).error, /Latitude must be/)
})

test('an existing place is found by its exact name', () => {
  assert.equal(findPlaceByName(places, ' Bristol ').id, 9)
  assert.equal(findPlaceByName(places, 'bristol'), null, 'names are case-sensitive in the API')
})

test('creating a place posts it, and a duplicate name is explained', () => withFetch(
  (url, options, n) => n === 1 ? ok(201, { id: 12, name: 'Elmina' }) : fail(409),
  async calls => {
    assert.deepEqual(await locationsApi.create({ name: 'Elmina' }), { id: 12, name: 'Elmina' })
    assert.equal(calls[0].url, '/api/locations')
    assert.equal(calls[0].method, 'POST')
    assert.deepEqual(JSON.parse(calls[0].body), { name: 'Elmina' })
    await assert.rejects(locationsApi.create({ name: 'Elmina' }), error => error.status === 409 && /already exists/.test(error.message))
  }))
