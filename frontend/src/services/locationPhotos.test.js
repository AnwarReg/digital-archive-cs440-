import { test } from 'node:test'
import assert from 'node:assert/strict'
import { acceptLocationPhotos, MAX_PHOTO_BYTES, planLocationPhotos, sendLocationPhotos } from './locationPhotos.js'

const file = (name, size = 100, type = 'image/jpeg') => ({ name, size, type, lastModified: 1 })

test('selection supports multiple photos and checks type, size, empty files, and duplicates', () => {
  const existing = file('one.jpg')
  const { accepted, skipped } = acceptLocationPhotos([existing], [
    file('ten.jpg'), file('two.PNG', MAX_PHOTO_BYTES, 'image/png'), existing,
    file('large.jpg', MAX_PHOTO_BYTES + 1), file('wrong.gif', 100, 'image/gif'),
    file('wrong-mime.jpg', 100, 'image/png'), file('empty.jpg', 0),
  ])
  assert.deepEqual(accepted.map(photo => photo.name), ['ten.jpg', 'two.PNG'])
  assert.equal(skipped.length, 5)
  assert.match(skipped.find(photo => photo.name === 'large.jpg').reason, /20 MB/)
  assert.match(skipped.find(photo => photo.name === 'one.jpg').reason, /already selected/)
})

test('arranged photos append after existing positions and retries retain the original positions', () => {
  const arranged = [{ key: 'second', caption: 'Second chosen first' }, { key: 'first', caption: 'First chosen second' }]
  const planned = planLocationPhotos(arranged, [{ position: 2 }, { position: 7 }])
  assert.deepEqual(planned.map(photo => [photo.key, photo.position, photo.caption]), [
    ['second', 8, 'Second chosen first'], ['first', 9, 'First chosen second'],
  ])
  assert.deepEqual(planLocationPhotos(planned, [{ position: 8 }, { position: 10 }]), planned)
  assert.deepEqual(planLocationPhotos(arranged).map(photo => photo.position), [1, 2])
})

test('partial failures keep successful photos and retry only failures with unchanged positions', async () => {
  let items = planLocationPhotos([
    { key: 'one', file: file('one.jpg'), caption: 'First', status: 'ready' },
    { key: 'two', file: file('two.jpg'), caption: 'Second', status: 'ready' },
  ])
  const calls = []
  const patch = (key, changes) => { items = items.map(item => item.key === key ? { ...item, ...changes } : item) }
  const upload = async (id, photo, options) => {
    calls.push([id, photo.name, options.position, options.caption])
    options.onProgress(.5)
    if (photo.name === 'two.jpg' && calls.length === 2) throw new Error('Synthetic upload failure')
    return { id: options.position, position: options.position }
  }
  assert.deepEqual(await sendLocationPhotos(9, items, { onItem: patch, upload }), { failed: 1 })
  assert.equal(items[0].status, 'uploaded')
  assert.equal(items[0].progress, 1)
  assert.equal(items[1].status, 'failed')
  assert.match(items[1].error, /Synthetic/)
  assert.deepEqual(await sendLocationPhotos(9, items, { onItem: patch, upload }), { failed: 0 })
  assert.deepEqual(calls, [[9, 'one.jpg', 1, 'First'], [9, 'two.jpg', 2, 'Second'], [9, 'two.jpg', 2, 'Second']])
  assert.ok(items.every(item => item.status === 'uploaded' && item.progress === 1))
})

test('uploads are bounded to four concurrent photos and abort prevents more work', async () => {
  const controller = new AbortController()
  let running = 0
  let maximum = 0
  let started = 0
  const items = planLocationPhotos(Array.from({ length: 10 }, (_, key) => ({ key, file: file(`${key}.jpg`), status: 'ready' })))
  await sendLocationPhotos(3, items, {
    signal: controller.signal,
    upload: async () => {
      started += 1
      running += 1
      maximum = Math.max(maximum, running)
      await Promise.resolve()
      controller.abort()
      running -= 1
      throw new DOMException('Cancelled', 'AbortError')
    },
  })
  assert.equal(maximum, 4)
  assert.equal(started, 4)
})
