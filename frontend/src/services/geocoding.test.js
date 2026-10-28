import { test } from 'node:test'
import assert from 'node:assert/strict'
import { geocodeQuery, normalizeGeocodeResults, searchPlaceCoordinates } from './geocoding.js'

test('geocode query prefers the modern name and otherwise combines historical name and region', () => {
  assert.equal(geocodeQuery({ name: 'Elmina', modern_name: 'Edina, Ghana', region: 'Gold Coast' }), 'Edina, Ghana')
  assert.equal(geocodeQuery({ name: 'Elmina', region: 'Ghana' }), 'Elmina, Ghana')
  assert.equal(geocodeQuery({ name: 'Elmina' }), 'Elmina')
  assert.equal(geocodeQuery({ name: ' ', region: ' ' }), '')
})

test('geocode results include valid coordinates and omit malformed results', () => {
  assert.deepEqual(normalizeGeocodeResults([
    { place_id: 12, display_name: 'Elmina, Ghana', lat: '5.08', lon: '-1.35', type: 'town' },
    { display_name: 'Outside the globe', lat: '91', lon: '0' },
    { display_name: '', lat: '5', lon: '-1' },
  ]), [{
    id: '12', label: 'Elmina, Ghana', latitude: 5.08, longitude: -1.35, category: 'town',
  }])
})

test('geocode search uses the authenticated archive proxy and caches its result', async () => {
  const original = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, options) => {
    calls.push([url, options])
    return { ok: true, json: async () => [{ id: '34', label: 'Synthetic archive place', latitude: 5.08, longitude: -1.35, category: '' }] }
  }
  const place = { name: 'Synthetic archive place' }
  try {
    const first = await searchPlaceCoordinates(place)
    const second = await searchPlaceCoordinates(place)
    assert.deepEqual(second, first)
    assert.equal(calls.length, 1)
    assert.equal(calls[0][0], '/api/geocoding/places?q=Synthetic+archive+place')
  } finally { globalThis.fetch = original }
})
