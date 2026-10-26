import { test } from 'node:test'
import assert from 'node:assert/strict'
import { filterComboboxOptions, resolveComboboxOption } from './comboboxOptions.js'

const options = [{ value: '', label: 'Any author' }, { value: 'Alice', label: 'Alice' }, { value: 'alice', label: 'alice' }, { value: 'Bob Smith', label: 'Bob Smith' }]

test('typing narrows available options by a case-insensitive substring', () => {
  assert.equal(filterComboboxOptions(options, ''), options)
  assert.deepEqual(filterComboboxOptions(options, ' ALI ').map(option => option.value), ['Alice', 'alice'])
  assert.deepEqual(filterComboboxOptions(options, 'smith').map(option => option.value), ['Bob Smith'])
  assert.deepEqual(filterComboboxOptions(options, 'missing'), [])
})

test('only complete, unambiguous available values can be committed', () => {
  assert.equal(resolveComboboxOption(options, 'Alice').value, 'Alice')
  assert.equal(resolveComboboxOption(options, 'alice').value, 'alice')
  assert.equal(resolveComboboxOption(options, 'ALICE'), null)
  assert.equal(resolveComboboxOption(options, 'Bob smith').value, 'Bob Smith')
  assert.equal(resolveComboboxOption(options, 'Ali'), null)
  assert.equal(resolveComboboxOption(options, '').value, '')
})

test('modern location names can narrow the list while selection preserves the location ID', () => {
  const places = [{ value: '7', label: 'Annamaboe (Anomabu, Ghana)' }, { value: '8', label: 'Cape Coast' }]
  const [match] = filterComboboxOptions(places, 'anomabu')
  assert.equal(match.value, '7')
  assert.equal(resolveComboboxOption(places, match.label).value, '7')
  assert.equal(resolveComboboxOption(places, 'Anomabu'), null)
})
