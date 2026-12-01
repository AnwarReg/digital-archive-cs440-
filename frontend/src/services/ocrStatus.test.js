import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ocrStatusLabel } from './ocrStatus.js'

test('OCR status labels cover missing, active, and terminal jobs', () => {
  assert.equal(ocrStatusLabel(null, true, null), 'Not started')
  assert.equal(ocrStatusLabel({ status: 'pending' }, true, null), 'Queued')
  assert.equal(ocrStatusLabel({ status: 'processing', pages_done: 12, pages_total: 34 }, true, null), 'Running (12 of 34 images)')
  assert.equal(ocrStatusLabel({ status: 'done' }, true, null), 'Done')
  assert.equal(ocrStatusLabel({ status: 'failed' }, true, null), 'Failed')
  assert.equal(ocrStatusLabel({ status: 'cancelled' }, true, null), 'Cancelled')
  assert.equal(ocrStatusLabel(null, false, null), 'Checking status…')
  assert.equal(ocrStatusLabel(null, true, new Error('network')), 'Status unavailable')
})
