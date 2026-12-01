import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTokenGetter } from './api.js'
import { completeUpload, uploadLocationPhoto, uploadPage } from './uploadApi.js'

// A stand-in for XMLHttpRequest that records the request and lets each test play the response.
class FakeXhr {
  static last = null
  constructor() {
    FakeXhr.last = this
    this.headers = {}
    this.upload = {}
  }
  open(method, url) { this.method = method; this.url = url }
  setRequestHeader(name, value) { this.headers[name] = value }
  send(body) { this.body = body }
  abort() { this.onabort?.() }
  respond(status, body = '') { this.status = status; this.responseText = typeof body === 'string' ? body : JSON.stringify(body); this.onload() }
}

async function withXhr(run) {
  const original = globalThis.XMLHttpRequest
  globalThis.XMLHttpRequest = FakeXhr
  setTokenGetter(async () => 'session-token')
  try { await run() } finally { globalThis.XMLHttpRequest = original; setTokenGetter(async () => null); FakeXhr.last = null }
}
const file = new File(['scan'], 'DSC_0161.jpg', { type: 'image/jpeg' })
// uploadPage awaits the token before opening the request, so let that settle first.
const started = async () => { await new Promise(resolve => setTimeout(resolve, 0)); return FakeXhr.last }

test('a page is posted as multipart with its file and position, authenticated by header', () => withXhr(async () => {
  const progress = []
  const upload = uploadPage(7, file, { position: 3, onProgress: fraction => progress.push(fraction) })
  const xhr = await started()
  assert.equal(xhr.method, 'POST')
  assert.equal(xhr.url, '/api/documents/7/images')
  assert.equal(xhr.headers.Authorization, 'Bearer session-token')
  assert.equal('Content-Type' in xhr.headers, false, 'the browser must set the multipart boundary')
  assert.equal(xhr.body.get('file').name, 'DSC_0161.jpg')
  assert.equal(xhr.body.get('position'), '3')
  xhr.upload.onprogress({ lengthComputable: true, loaded: 50, total: 200 })
  xhr.upload.onprogress({ lengthComputable: false, loaded: 0, total: 0 })
  xhr.upload.onprogress({ lengthComputable: true, loaded: 200, total: 200 })
  xhr.respond(201, { id: 5, document_id: 7, position: 3 })
  assert.deepEqual(await upload, { id: 5, document_id: 7, position: 3 })
  assert.deepEqual(progress, [0.25, 1])
}))

test('failed uploads reject with the status and a readable message', () => withXhr(async () => {
  const cases = [
    [409, { detail: 'Position 3 is already taken for this document' }, /Position 3 is already taken/],
    [413, '', /larger than the server accepts/],
    [422, { detail: [{ msg: 'field required' }] }, /could not accept this file/],
    [500, 'Internal Server Error', /valid image/],
  ]
  for (const [status, body, message] of cases) {
    const upload = uploadPage(7, file, { position: 1 })
    const xhr = await started()
    xhr.respond(status, body)
    await assert.rejects(upload, error => error.status === status && message.test(error.message))
  }
}))

test('a network failure rejects without a status', () => withXhr(async () => {
  const upload = uploadPage(7, file, { position: 1 })
  const xhr = await started()
  xhr.onerror()
  await assert.rejects(upload, error => error.status === undefined && /unavailable/.test(error.message))
}))

test('aborting cancels the request and rejects as an abort', () => withXhr(async () => {
  const controller = new AbortController()
  const upload = uploadPage(7, file, { position: 1, signal: controller.signal })
  await started()
  controller.abort()
  await assert.rejects(upload, error => error.name === 'AbortError')
  await assert.rejects(uploadPage(7, file, { position: 1, signal: controller.signal }), error => error.name === 'AbortError')
}))

test('location photos use the protected multipart location endpoint with a trimmed caption', () => withXhr(async () => {
  const progress = []
  const upload = uploadLocationPhoto(12, file, { position: 4, caption: '  Fort entrance  ', onProgress: value => progress.push(value) })
  const xhr = await started()
  assert.equal(xhr.method, 'POST')
  assert.equal(xhr.url, '/api/locations/12/images')
  assert.equal(xhr.headers.Authorization, 'Bearer session-token')
  assert.equal('Content-Type' in xhr.headers, false)
  assert.equal(xhr.body.get('caption'), 'Fort entrance')
  assert.equal(xhr.body.get('position'), '4')
  assert.equal(xhr.body.get('file').name, file.name)
  xhr.upload.onprogress({ lengthComputable: true, loaded: 1, total: 2 })
  xhr.respond(201, { id: 5, location_id: 12, position: 4 })
  assert.deepEqual(await upload, { id: 5, location_id: 12, position: 4 })
  assert.deepEqual(progress, [.5])
}))

test('location photo errors explain missing places, positions, size limits, and unsupported types', () => withXhr(async () => {
  for (const [status, message] of [[404, /place no longer exists/], [409, /position is already taken/], [413, /20 MB/], [415, /JPEG and PNG/]]) {
    const upload = uploadLocationPhoto(12, file, { position: 1, caption: '' })
    const xhr = await started()
    assert.equal(xhr.body.has('caption'), false)
    xhr.respond(status)
    await assert.rejects(upload, error => error.status === status && message.test(error.message))
  }
}))

test('complete-upload is a POST to the document and explains an empty document', async () => {
  const original = globalThis.fetch
  const seen = []
  setTokenGetter(async () => 'session-token')
  globalThis.fetch = async (url, options) => {
    seen.push([url, options.method, options.headers.Authorization])
    return seen.length === 1
      ? { ok: true, status: 201, json: async () => ({ id: 3, status: 'pending' }) }
      : { ok: false, status: 400 }
  }
  try {
    assert.deepEqual(await completeUpload(7), { id: 3, status: 'pending' })
    await assert.rejects(completeUpload(7), error => error.status === 400 && /at least one image/.test(error.message))
    assert.deepEqual(seen[0], ['/api/documents/7/complete-upload', 'POST', 'Bearer session-token'])
  } finally { globalThis.fetch = original; setTokenGetter(async () => null) }
})
