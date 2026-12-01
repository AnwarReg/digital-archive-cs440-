import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ACCEPT_ATTRIBUTE, acceptFiles, canPreview, createRunLock, describeActiveJob, describeUploadFailure, hasUnsavedUploads, isActiveJob, moveItem, pageStem, planUploads, runPool, sortByName } from './uploadQueue.js'

const files = (...names) => names.map(name => ({ name, size: 10, type: '' }))
const names = list => list.map(file => file.name)
const page = (filename, position) => ({ id: position, filename, position })
const summary = items => items.map(item => `${item.key}:${item.position}:${item.status}`)

test('new files join the tray in natural name order', () => {
  const { accepted, skipped } = acceptFiles([], files('DSC_0100.jpg', 'DSC_0099.jpg', 'DSC_0101.JPG'))
  assert.deepEqual(names(accepted), ['DSC_0099.jpg', 'DSC_0100.jpg', 'DSC_0101.JPG'])
  assert.deepEqual(skipped, [])
  assert.deepEqual(names(sortByName(files('b10.jpg', 'b9.jpg', 'A1.jpg'))), ['A1.jpg', 'b9.jpg', 'b10.jpg'])
})

test('JPEG, PNG, and NEF are accepted, by extension and in any case', () => {
  const { accepted, skipped } = acceptFiles([], files('a.jpeg', 'b.PNG', 'c.JPG', 'notes.pdf', 'scan.tiff', 'noextension'))
  assert.deepEqual(names(accepted), ['a.jpeg', 'b.PNG', 'c.JPG'])
  assert.deepEqual(names(skipped), ['noextension', 'notes.pdf', 'scan.tiff'])
  assert.equal(ACCEPT_ATTRIBUTE, '.jpg,.jpeg,.png,.nef')
})

test('NEF camera raw files join the upload tray without a browser preview', () => {
  const { accepted, skipped } = acceptFiles([], files('DSC_0161.NEF', 'DSC_0162.nef', 'DSC_0163.JPG'))
  assert.deepEqual(names(accepted), ['DSC_0161.NEF', 'DSC_0162.nef', 'DSC_0163.JPG'])
  assert.deepEqual(skipped, [])
  assert.equal(canPreview('DSC_0161.NEF'), false)
})

test('a name already in the tray, or twice in one selection, is left out', () => {
  const { accepted, skipped } = acceptFiles(files('IMG_1.jpg'), files('IMG_1.png', 'IMG_2.jpg', 'IMG_2.jpeg'))
  assert.deepEqual(names(accepted), ['IMG_2.jpeg'])
  assert.deepEqual(names(skipped), ['IMG_1.png', 'IMG_2.jpg'])
  assert.match(skipped[0].reason, /same name/)
})

test('only JPEG and PNG get a browser preview', () => {
  assert.equal(canPreview('a.JPG'), true)
  assert.equal(canPreview('a.png'), true)
  assert.equal(canPreview('DSC_0161.NEF'), false)
})

test('moving a tile drops it at the target index and leaves the rest in order', () => {
  assert.deepEqual(moveItem(['a', 'b', 'c', 'd'], 0, 2), ['b', 'c', 'a', 'd'])
  assert.deepEqual(moveItem(['a', 'b', 'c', 'd'], 3, 0), ['d', 'a', 'b', 'c'])
  assert.deepEqual(moveItem(['a', 'b', 'c'], 1, 99), ['a', 'c', 'b'])
  const list = ['a', 'b']
  assert.equal(moveItem(list, 1, 1), list)
  assert.equal(moveItem(list, 5, 0), list)
})

test('a new document numbers images 1…N in the order they were arranged', () => {
  assert.deepEqual(summary(planUploads(files('c.jpg', 'a.jpg', 'b.png'))), ['c:1:queued', 'a:2:queued', 'b:3:queued'])
})

test('new images go after the last page, leaving gaps from deleted pages alone', () => {
  // Pages at 1 and 3 (page 2 was deleted): a new image is page 4, not page 2.
  assert.deepEqual(summary(planUploads(files('new.jpg'), [page('a', 1), page('c', 3)])), ['new:4:queued'])
})

test('resuming after older pages refills only the interrupted batch\'s own gaps', () => {
  // x, y were already there (1–2); the batch p1–p4 was planned at 3–6 and only p1 and p3 arrived.
  const stored = [page('x', 1), page('y', 2), page('p1', 3), page('p3', 5)]
  assert.deepEqual(summary(planUploads(files('p1.jpg', 'p2.jpg', 'p3.jpg', 'p4.jpg'), stored)),
    ['p1:3:existing', 'p2:4:queued', 'p3:5:existing', 'p4:6:queued'])
})

test('a retried image keeps its planned position while it is free', () => {
  const stored = [page('a', 1), page('b', 2), page('d', 4)]
  assert.deepEqual(summary(planUploads(files('c.jpg'), stored, { keep: new Map([['c', 3]]) })), ['c:3:queued'])
  // Someone else took position 3 meanwhile: the image goes after the last page instead.
  const taken = [...stored, page('other', 3)]
  assert.deepEqual(summary(planUploads(files('c.jpg'), taken, { keep: new Map([['c', 3]]) })), ['c:5:queued'])
})

test('pending and processing OCR jobs block new images, finished ones do not', () => {
  for (const status of ['pending', 'processing']) assert.equal(isActiveJob({ status }), true)
  for (const status of ['done', 'failed', 'cancelled']) assert.equal(isActiveJob({ status }), false)
  assert.equal(isActiveJob(null), false)
  assert.match(describeActiveJob({ status: 'processing', pages_done: 12, pages_total: 34 }), /running .*12 of 34 images/)
  assert.match(describeActiveJob({ status: 'pending', pages_done: 0, pages_total: 34 }), /queued/)
})

test('images are appended after the ones a document already has', () => {
  assert.deepEqual(summary(planUploads(files('c.jpg', 'd.jpg'), [page('a', 1), page('b', 2)])), ['c:3:queued', 'd:4:queued'])
})

test('resuming an interrupted upload skips stored images and refills the gaps in order', () => {
  // The first run planned positions 1–5; images 2 and 4 never arrived.
  const stored = [page('p1', 1), page('p3', 3), page('p5', 5)]
  assert.deepEqual(summary(planUploads(files('p1.jpg', 'p2.jpg', 'p3.jpg', 'p4.jpg', 'p5.jpg'), stored)),
    ['p1:1:existing', 'p2:2:queued', 'p3:3:existing', 'p4:4:queued', 'p5:5:existing'])
})

test('the stem matches how the server stores file names', () => {
  assert.equal(pageStem('DSC_0161.jpg'), 'DSC_0161')
  assert.equal(pageStem('page.1.jpg'), 'page.1')
  assert.equal(pageStem('.hidden'), '.hidden')
  assert.equal(pageStem('plain'), 'plain')
})

test('the pool never runs more than the limit at once and finishes every item', async () => {
  let active = 0
  let peak = 0
  const done = []
  await runPool(Array.from({ length: 23 }, (_, index) => index), async item => {
    active += 1
    peak = Math.max(peak, active)
    await new Promise(resolve => setTimeout(resolve, 2))
    done.push(item)
    active -= 1
  }, { limit: 5 })
  assert.equal(peak, 5)
  assert.deepEqual([...done].sort((a, b) => a - b), Array.from({ length: 23 }, (_, index) => index))
})

test('the pool defaults to five lanes and handles an empty queue', async () => {
  let peak = 0
  let active = 0
  await runPool(Array.from({ length: 12 }, (_, index) => index), async () => {
    active += 1
    peak = Math.max(peak, active)
    await new Promise(resolve => setTimeout(resolve, 1))
    active -= 1
  })
  assert.equal(peak, 5)
  await runPool([], async () => assert.fail('no work expected'))
})

test('aborting stops new items from starting', async () => {
  const controller = new AbortController()
  const started = []
  await runPool([1, 2, 3, 4, 5, 6], async item => {
    started.push(item)
    if (item === 2) controller.abort()
    await new Promise(resolve => setTimeout(resolve, 1))
  }, { limit: 1, signal: controller.signal })
  assert.deepEqual(started, [1, 2])
})

test('failure messages are readable and use the server detail for conflicts', () => {
  assert.match(describeUploadFailure(409, 'Position 3 is already taken for this document'), /Position 3/)
  assert.match(describeUploadFailure(409), /already exists/)
  for (const status of [401, 403, 404, 413, 422, 500]) assert.ok(describeUploadFailure(status).length > 10)
  assert.match(describeUploadFailure(500), /valid image/)
  assert.match(describeUploadFailure(415), /not supported\. Use JPEG, PNG or NEF/)
})

test('only one upload run can hold the lock until it is released', () => {
  const lock = createRunLock()
  assert.equal(lock.held, false)
  assert.equal(lock.acquire(), true)
  assert.equal(lock.acquire(), false, 'a second click while planning is refused')
  assert.equal(lock.held, true)
  lock.release()
  assert.equal(lock.acquire(), true, 'a retry after the run finishes is allowed')
})

test('leaving the page warns while chosen images are not all saved', () => {
  const tray = (...statuses) => statuses.map(status => ({ status }))
  assert.equal(hasUnsavedUploads([]), false)
  assert.equal(hasUnsavedUploads(tray('uploaded', 'existing')), false)
  for (const status of ['ready', 'queued', 'uploading', 'failed']) assert.equal(hasUnsavedUploads(tray('uploaded', status)), true, status)
  assert.equal(hasUnsavedUploads(tray('uploaded'), true), true, 'A run in progress')
})
