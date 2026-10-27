import { test } from 'node:test'
import assert from 'node:assert/strict'
import { linkLocationDocuments } from './locationDocuments.js'

test('link retries keep completed associations and retry only failed documents', async () => {
  let documents = [
    { id: 1, reference: 'Already linked', status: 'linked' },
    { id: 2, reference: 'New link', status: 'selected' },
    { id: 3, reference: 'Retry link', status: 'selected' },
  ]
  const calls = []
  const onItem = (id, patch) => { documents = documents.map(document => document.id === id ? { ...document, ...patch } : document) }
  const link = async (id, locationId) => {
    calls.push([id, locationId])
    if (id === 3 && calls.length === 2) throw new Error('Synthetic connection failure')
  }
  assert.deepEqual(await linkLocationDocuments(9, documents, { onItem, link }), { failed: 1 })
  assert.deepEqual(documents.map(document => document.status), ['linked', 'linked', 'failed'])
  assert.match(documents[2].error, /connection failure/)
  assert.deepEqual(await linkLocationDocuments(9, documents, { onItem, link }), { failed: 0 })
  assert.deepEqual(calls, [[2, 9], [3, 9], [3, 9]])
  assert.ok(documents.every(document => document.status === 'linked'))
})

test('leaving the form prevents queued links and further UI updates', async () => {
  const controller = new AbortController()
  controller.abort()
  await linkLocationDocuments(9, [{ id: 1, status: 'selected' }], {
    signal: controller.signal,
    link: () => assert.fail('No link should start after cancellation'),
    onItem: () => assert.fail('No UI updates should occur after cancellation'),
  })
})
