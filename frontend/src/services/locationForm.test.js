import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildLocationPatch, buildLocationPayload, locationDraft } from './locationForm.js'

const draft = values => ({ ...locationDraft({}), ...values })

test('creating a place needs only a trimmed name; optional fields become null', () => {
  assert.deepEqual(buildLocationPayload(draft({ name: '  Annamaboe  ' })), {
    payload: { name: 'Annamaboe', modern_name: null, kind: null, region: null, description: null, latitude: null, longitude: null },
  })
  assert.match(buildLocationPayload(draft({ name: '   ' })).error, /name/)
})

test('create accepts contextual details and zero coordinates', () => {
  const result = buildLocationPayload(draft({ name: 'Place', modern_name: ' Today ', kind: ' Town ', region: ' Coast ', description: ' A note. ', latitude: '0', longitude: '0' }))
  assert.deepEqual(result.payload, { name: 'Place', modern_name: 'Today', kind: 'Town', region: 'Coast', description: 'A note.', latitude: 0, longitude: 0 })
})

test('coordinate pairs and geographic limits are checked before sending', () => {
  for (const [latitude, longitude] of [['1', ''], ['', '0'], ['91', '0'], ['0', '-181'], ['NaN', '0'], ['Infinity', '0']]) {
    assert.ok(buildLocationPayload(draft({ name: 'Place', latitude, longitude })).error)
  }
  assert.equal(buildLocationPayload(draft({ name: 'Place', latitude: '-90', longitude: '180' })).error, undefined)
})

test('editing preserves untouched metadata and sends coordinates together when one changes', () => {
  const original = buildLocationPayload(draft({ name: 'Place', description: 'Keep', latitude: '1', longitude: '2' })).payload
  assert.deepEqual(buildLocationPatch(original, locationDraft(original)), { payload: {} })
  const edited = { ...locationDraft(original), description: '', latitude: '3' }
  assert.deepEqual(buildLocationPatch(original, edited), { payload: { description: null, latitude: 3, longitude: 2 } })
  assert.deepEqual(buildLocationPatch(original, { ...locationDraft(original), latitude: '', longitude: '' }).payload, { latitude: null, longitude: null })
})
