import { test } from 'node:test'
import assert from 'node:assert/strict'
import { filterMapPlaces, groupMapPlaces, hasCoordinates, mapHref } from './mapPlaces.js'
import { locationsApi } from './locationsApi.js'

test('coordinates accept zero and reject missing, invalid and out-of-range pairs', () => {
  assert.equal(hasCoordinates({ latitude: 0, longitude: 0 }), true)
  for (const place of [{ latitude: null, longitude: 0 }, { latitude: 0 }, { latitude: NaN, longitude: 0 }, { latitude: 91, longitude: 0 }, { latitude: 0, longitude: -181 }]) assert.equal(hasCoordinates(place), false)
})
test('shared coordinates retain every place and search supports modern names and regions', () => {
  const places = [{ id: 1, name: 'Old town', modern_name: 'New town', region: 'Coast', latitude: 0, longitude: 0 }, { id: 2, name: 'Fort', latitude: 0, longitude: 0 }, { id: 3, name: 'Unknown' }]
  assert.deepEqual(groupMapPlaces(places).map(group => group.map(place => place.id)), [[1, 2]])
  assert.deepEqual(filterMapPlaces(places, ' NEW ').map(place => place.id), [1])
  assert.deepEqual(filterMapPlaces(places, 'coast').map(place => place.id), [1])
  assert.equal(filterMapPlaces(places, '').length, 3)
  assert.equal(mapHref(2, 7), '#view=map&id=2&document_id=7')
})
test('map API request includes coordinate and document filters and preserves abort signal', async () => {
  const original = globalThis.fetch
  const signal = new AbortController().signal
  globalThis.fetch = async (url, options) => {
    assert.equal(url, '/api/locations?has_coordinates=true&document_id=7')
    assert.equal(options.signal, signal)
    return { ok: true, json: async () => [] }
  }
  try { assert.deepEqual(await locationsApi.list({ signal, params: { has_coordinates: true, document_id: 7 } }), []) }
  finally { globalThis.fetch = original }
})
