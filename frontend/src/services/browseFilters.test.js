import { test } from 'node:test'
import assert from 'node:assert/strict'
import { locationFilterOptions } from './browseFilters.js'

test('location options keep linked IDs even when another place shares a modern name', () => {
  assert.deepEqual(locationFilterOptions([{ id: 2, name: 'Historical fort' }], [
    { id: 1, name: 'Unlinked town', modern_name: 'Shared modern name' },
    { id: 2, name: 'Historical fort', modern_name: 'Shared modern name' },
  ]), [{ value: '2', label: 'Historical fort (Shared modern name)' }])
})

test('distinct places sharing an alias stay separate selectable options', () => {
  const places = [{ id: 1, name: 'First fort', modern_name: 'Same town' }, { id: 2, name: 'Second fort', modern_name: 'Same town' }]
  assert.deepEqual(locationFilterOptions(places, places).map(option => option.value), ['1', '2'])
})

test('historical names remain usable when optional location details are unavailable', () => {
  assert.deepEqual(locationFilterOptions([{ id: 3, name: 'Cape Coast' }]), [{ value: '3', label: 'Cape Coast' }])
  assert.deepEqual(locationFilterOptions([{ id: 3, name: 'Cape Coast' }], [{ id: 3, modern_name: '  cape coast  ' }]), [{ value: '3', label: 'Cape Coast' }])
  assert.deepEqual(locationFilterOptions(), [])
})
