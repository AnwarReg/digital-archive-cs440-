import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

let server, React, createRoot, act, EditFiles, root, host, dom
const originalFetch = globalThis.fetch
const originalXHR = globalThis.XMLHttpRequest
const originalFormData = globalThis.FormData
const confirmMessages = []
const response = (body, status = 200) => ({ ok: status < 400, status, json: async () => structuredClone(body) })
const settle = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) }) }
const button = text => [...host.querySelectorAll('button')].find(node => node.textContent.trim() === text)
async function click(node) {
  assert.ok(node, 'Expected control exists')
  await act(async () => node.click())
  await settle()
}
async function mount(fetcher, route = { id: '7' }) {
  globalThis.fetch = fetcher
  host = document.createElement('div'); document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(React.createElement(EditFiles, { route })))
  await settle()
}
async function cleanup() { await act(async () => root.unmount()); host.remove() }

before(async () => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
  for (const name of ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'Node', 'Event', 'File', 'getComputedStyle']) globalThis[name] = dom.window[name]
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} }
  window.matchMedia = query => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  dom.window.confirm = message => { confirmMessages.push(message); return true }
  // The transcript's scan viewer scrolls itself; jsdom has no layout to scroll.
  dom.window.HTMLElement.prototype.scrollTo = () => {}
  React = await import('react'); ({ act } = React); ({ createRoot } = await import('react-dom/client'))
  server = await createServer({ configFile: false, plugins: [react()], server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
  ;({ default: EditFiles } = await server.ssrLoadModule('/src/components/EditFiles.jsx'))
})
after(async () => { globalThis.fetch = originalFetch; globalThis.XMLHttpRequest = originalXHR; globalThis.FormData = originalFormData; await server?.close(); dom?.window.close() })

test('the editor accepts successive page upload batches without leaving the document', async () => {
  const createObjectURL = URL.createObjectURL
  const revokeObjectURL = URL.revokeObjectURL
  URL.createObjectURL = file => `blob:${file.name}`
  URL.revokeObjectURL = () => {}
  const stored = []
  const requests = []
  globalThis.FormData = class { append() {} }
  globalThis.XMLHttpRequest = class {
    upload = {}
    open(method, url) { this.url = url; requests.push([url, method]) }
    setRequestHeader() {}
    send() {
      const id = 100 + stored.length
      stored.push({ id, filename: `page-${id}`, position: id - 99 })
      this.status = 201
      this.responseText = JSON.stringify(stored.at(-1))
      this.onload()
    }
  }
  await mount(async (url, options = {}) => {
    if (url === '/api/documents/7') return response({ id: 7, reference: 'ARCHIVE/7', authors: [], subjects: [], locations: [] })
    if (url === '/api/documents/7/images') return response(stored)
    if (url === '/api/ocr-jobs/7') return response({}, 404)
    if (url === '/api/locations') return response([])
    if (url === '/api/documents') return response({ items: [], total: 0, page: 1, page_size: 20 })
    throw new Error(`Unexpected request: ${options.method || 'GET'} ${url}`)
  })
  const choose = async name => {
    const input = host.querySelector('input[type="file"]')
    assert.ok(input, 'file picker is available for the next batch')
    Object.defineProperty(input, 'files', { configurable: true, value: [new File(['scan'], name)] })
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
    await click(button('Upload 1 image'))
    await settle()
  }
  try {
    await click(button('Add images'))
    await choose('first.jpg')
    assert.equal(host.querySelector('input[type="file"]'), null, 'successful batch closes the uploader')
    assert.match(host.textContent, /1 images/)
    await click(button('Add images'))
    await choose('second.jpg')
    assert.equal(requests.filter(([url, method]) => url === '/api/documents/7/images' && method === 'POST').length, 2)
    assert.match(host.textContent, /2 images/)
    assert.equal(host.querySelector('input[type="file"]'), null)
  } finally {
    await cleanup()
    URL.createObjectURL = createObjectURL
    URL.revokeObjectURL = revokeObjectURL
  }
})

test('the document list can delete a record without opening it', async () => {
  const requests = []
  let items = [{ id: 7, reference: 'ARCHIVE/7', authors: [], subjects: [] }]
  await mount(async (url, options = {}) => {
    requests.push([url, options.method || 'GET'])
    if (url.startsWith('/api/documents?')) return response({ items, total: items.length, page: 1, page_size: 20 })
    if (url === '/api/documents/7' && options.method === 'DELETE') {
      items = []
      return response(null, 204)
    }
    throw new Error(`Unexpected request: ${options.method || 'GET'} ${url}`)
  }, {})
  try {
    dom.window.confirm = message => { confirmMessages.push(message); return false }
    await click(host.querySelector('[aria-label="Delete archive ARCHIVE/7"]'))
    assert.match(confirmMessages.at(-1), /ARCHIVE\/7/)
    assert.equal(requests.filter(([, method]) => method === 'DELETE').length, 0)

    dom.window.confirm = message => { confirmMessages.push(message); return true }
  // The transcript's scan viewer scrolls itself; jsdom has no layout to scroll.
  dom.window.HTMLElement.prototype.scrollTo = () => {}
    await click(host.querySelector('[aria-label="Delete archive ARCHIVE/7"]'))
    assert.equal(requests.filter(([, method]) => method === 'DELETE').length, 1)
    assert.match(host.textContent, /Archive “ARCHIVE\/7” deleted/)
    assert.match(host.textContent, /No archives found/)
  } finally { await cleanup() }
})

test('edit files saves a full page reorder once and retries failed OCR', async () => {
  confirmMessages.length = 0
  let pages = [
    { id: 12, position: 1, page_label: null, thumbnail_url: '/page-1.jpg' },
    { id: 13, position: 2, page_label: null, thumbnail_url: '/page-2.jpg' },
  ]
  let job = { status: 'failed', pages_done: 0, pages_total: 2, error: 'Temporary OCR failure' }
  const requests = []
  await mount(async (url, options = {}) => {
    requests.push([url, options.method || 'GET', options.body])
    if (url === '/api/documents/7') return response({ id: 7, reference: 'ARCHIVE/7', authors: [], subjects: [], locations: [] })
    if (url === '/api/documents/7/images') return response(pages)
    if (url === '/api/ocr-jobs/7') return response(job)
    if (url === '/api/locations') return response([])
    if (url === '/api/documents') return response({ items: [], total: 0, page: 1, page_size: 20 })
    if (url.startsWith('/api/documents/7/images/') && options.method === 'PATCH') {
      const imageId = Number(url.split('/').at(-1))
      const page = pages.find(item => item.id === imageId)
      Object.assign(page, JSON.parse(options.body))
      return response(page)
    }
    if (url === '/api/documents/7/images/order' && options.method === 'PUT') {
      const ids = JSON.parse(options.body).image_ids
      pages = ids.map((id, index) => ({ ...pages.find(page => page.id === id), position: index + 1 }))
      return response(pages)
    }
    if (url === '/api/documents/7/complete-upload' && options.method === 'POST') {
      job = { status: 'pending', pages_done: 0, pages_total: pages.length, error: null }
      return response(job, 201)
    }
    throw new Error(`Unexpected request: ${options.method || 'GET'} ${url}`)
  })
  try {
    assert.match(host.textContent, /Prepare crops, splits, and image order first/)
    const initialDocumentReads = requests.filter(([url, method]) => url === '/api/documents/7' && method === 'GET').length
    const initialPageReads = requests.filter(([url, method]) => url === '/api/documents/7/images' && method === 'GET').length
    const label = host.querySelector('input[placeholder="Page label, e.g. 6–7"]')
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(label, 'Cover')
      label.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
    assert.match(host.textContent, /Unsaved · saves when you leave this field/)
    await act(async () => label.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true })))
    await settle()
    assert.ok(requests.some(([url, method, body]) => url === '/api/documents/7/images/12' && method === 'PATCH' && JSON.parse(body).page_label === 'Cover'))
    assert.equal(requests.filter(([url, method]) => url === '/api/documents/7' && method === 'GET').length, initialDocumentReads)
    assert.equal(requests.filter(([url, method]) => url === '/api/documents/7/images' && method === 'GET').length, initialPageReads)
    assert.match(host.textContent, /Saved/)
    assert.equal(button('Save label'), undefined)

    // Only the open page's label is shown; unsaved labels of other pages wait for Save all labels.
    const typeLabel = async value => {
      const input = host.querySelector('input[placeholder="Page label, e.g. 6–7"]')
      await act(async () => {
        Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, value)
        input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
      })
    }
    await typeLabel('Front cover')
    await click(host.querySelector('[aria-label="Preview Image 2"]'))
    await typeLabel('Endpaper')
    await click(button('Save all labels'))
    assert.deepEqual(requests.filter(([url, method]) => method === 'PATCH' && url.includes('/images/')).map(([url, , body]) => [url.split('/').at(-1), JSON.parse(body).page_label]), [
      ['12', 'Cover'], ['12', 'Front cover'], ['13', 'Endpaper'],
    ])
    assert.match(host.textContent, /All page labels saved/)

    // Moving works on the open image, from the toolbar above its scan.
    await click(host.querySelector('[aria-label="Preview Image Front cover"]'))
    await click(host.querySelector('[aria-label="Move Front cover later"]'))
    await click(button('Save image order'))
    assert.match(confirmMessages.at(-1), /OCR\/PDF processing.*searchable PDF/)
    const orderRequests = requests.filter(([, method, path]) => method === 'PUT' && path)
    assert.equal(orderRequests.length, 1)
    const put = requests.find(([url, method]) => url === '/api/documents/7/images/order' && method === 'PUT')
    assert.deepEqual(JSON.parse(put[2]), { image_ids: [13, 12] })

    assert.ok(button('Retry OCR'))
    await click(button('Retry OCR'))
    assert.ok(requests.some(([url, method]) => url === '/api/documents/7/complete-upload' && method === 'POST'))
    assert.match(host.textContent, /OCR status: Queued/)
    assert.match(host.textContent, /Image order and deletion wait for OCR to finish/)
    await click(host.querySelector('[aria-label="Preview Image Endpaper"]'))
    assert.equal(host.querySelector('[aria-label="Move Endpaper later"]').disabled, true)
    assert.equal(button('Delete image').disabled, true)
  } finally { await cleanup() }
})

test('editor splits a page and offers undo on the new halves', async () => {
  let pages = [{ id: 12, filename: 'spread', position: 1, page_label: null, thumbnail_url: '/page-1.jpg', crop_box: null, crop_base_box: null, split_id: null }]
  const requests = []
  await mount(async (url, options = {}) => {
    requests.push([url, options.method || 'GET', options.body])
    if (url === '/api/documents/7') return response({ id: 7, reference: 'ARCHIVE/7', authors: [], subjects: [], locations: [] })
    if (url === '/api/documents/7/images') return response(pages)
    if (url === '/api/ocr-jobs/7') return response({ status: 'done', pages_done: pages.length, pages_total: pages.length })
    if (url === '/api/locations') return response([])
    if (url === '/api/documents') return response({ items: [], total: 0, page: 1, page_size: 20 })
    if (url === '/api/documents/7/images/12/split' && options.method === 'POST') {
      pages = [
        { ...pages[0], id: 13, filename: 'spread-left', split_id: 'pair', split_side: 'left', crop_box: [0, 0, 50, 60] },
        { ...pages[0], id: 14, filename: 'spread-right', position: 2, split_id: 'pair', split_side: 'right', crop_box: [50, 0, 100, 60] },
      ]
      return response(pages)
    }
    if (url.endsWith('/file?variant=full')) return response({}, 404)
    throw new Error(`Unexpected request: ${options.method || 'GET'} ${url}`)
  })
  try {
    await click(button('Crop / split / rotate'))
    const editor = host.querySelector('form[aria-label="Edit image spread"]')
    assert.equal(editor.closest('ol[aria-label="Images"]'), null, 'the editor opens in the work area, not among the page cards')
    assert.ok(editor.closest('section[aria-label="Image 1"]'), 'the editor belongs to the open page')
    await click(button('Two pages'))
    await click(button('Cancel'))
    assert.equal(host.querySelector('form[aria-label="Edit image spread"]'), null)
    assert.equal(requests.filter(([, method]) => method === 'POST').length, 0, 'cancelling a draft sends no edit')
    await click(button('Crop / split / rotate'))
    await click(button('Two pages'))
    await click(button('Save as two pages'))
    assert.deepEqual(JSON.parse(requests.find(([url]) => url.endsWith('/12/split'))[2]), { fraction: 0.5 })
    // The open page's actions sit in the work area: one Undo split, for that half.
    assert.equal([...host.querySelectorAll('button')].filter(node => node.textContent.trim() === 'Undo split').length, 1)
    assert.equal(button('Undo split').disabled, false)
    assert.ok(host.querySelector('form[aria-label="Edit image spread-left"]'), 'saving keeps the image editor open')
    await click(button('Next image →'))
    assert.ok(host.querySelector('form[aria-label="Edit image spread-right"]'), 'the next page opens without closing the editor first')
    assert.equal(host.querySelector('[aria-label="Preview Image 2"]').getAttribute('aria-pressed'), 'true', 'the page strip follows the editor')
    assert.ok(button('Undo split'), 'the other half can be undone from its own page')
    assert.ok(button('Start text recognition'))
  } finally { await cleanup() }
})

test('drag rotation previews and saves an angle beyond the old straighten limit', async () => {
  let page = { id: 12, filename: 'spread', position: 1, page_label: null,
    thumbnail_url: '/page-1.jpg', rotation: 0, crop_box: null, crop_base_box: null, split_id: null }
  const rotations = []
  await mount(async (url, options = {}) => {
    if (url === '/api/documents/7') return response({ id: 7, reference: 'ARCHIVE/7', authors: [], subjects: [], locations: [] })
    if (url === '/api/documents/7/images') return response([page])
    if (url === '/api/ocr-jobs/7') return response({ status: 'done', pages_done: 1, pages_total: 1 })
    if (url === '/api/locations') return response([])
    if (url === '/api/documents/7/images/12/rotate' && options.method === 'POST') {
      const { degrees } = JSON.parse(options.body)
      rotations.push(degrees)
      page = { ...page, rotation: degrees, ocr_text: null }
      return response(page)
    }
    if (url.endsWith('/file?variant=full')) return response({}, 404)
    throw new Error(`Unexpected request: ${options.method || 'GET'} ${url}`)
  })
  try {
    await click(button('Crop / split / rotate'))
    await click(button('Two pages'))
    const handle = host.querySelector('button[aria-label="Drag to rotate image"]')
    const pointer = (type, x) => Object.assign(new Event(type, { bubbles: true }), { clientX: x, pointerId: 1 })
    // A long drag must remain available after the slider's former 15° limit.
    await act(async () => {
      handle.dispatchEvent(pointer('pointerdown', 0))
      handle.dispatchEvent(pointer('pointermove', 210))
      handle.dispatchEvent(pointer('pointerup', 210))
    })
    assert.match(host.textContent, /Rotation: 210°/)
    const previewImage = host.querySelector('form[aria-label="Edit image spread"] img')
    const cropLayer = previewImage.nextElementSibling
    assert.equal(cropLayer.style.transform, previewImage.style.transform, 'the crop frame and split line follow the photo preview')
    assert.ok(cropLayer.querySelector('[data-crop]'), 'the crop frame stays visible while rotating')
    assert.ok(cropLayer.querySelector('[data-handle="divider"]'), 'the split line stays inside the rotating crop frame')
    await click(button('Save angle'))
    assert.deepEqual(rotations, [-150])
  } finally { await cleanup() }
})

test('editor turns a saved page at once and keeps the crop and split controls available', async () => {
  let page = { id: 12, filename: 'upside-down', position: 1, page_label: null,
    image_key: 'before.jpg', thumbnail_url: '/page-1.jpg', rotation: 0,
    crop_box: null, crop_base_box: null, split_id: null }
  const requests = []
  await mount(async (url, options = {}) => {
    requests.push([url, options.method || 'GET', options.body])
    if (url === '/api/documents/7') return response({ id: 7, reference: 'ARCHIVE/7', authors: [], subjects: [], locations: [] })
    if (url === '/api/documents/7/images') return response([page])
    if (url === '/api/ocr-jobs/7') return response({ status: 'done', pages_done: 1, pages_total: 1 })
    if (url === '/api/locations') return response([])
    if (url === '/api/documents/7/images/12/rotate' && options.method === 'POST') {
      page = { ...page, rotation: 180, image_key: 'turned.jpg', ocr_text: null }
      return response(page)
    }
    if (url.endsWith('/file?variant=full')) return response({}, 404)
    throw new Error(`Unexpected request: ${options.method || 'GET'} ${url}`)
  })
  try {
    await click(button('Crop / split / rotate'))
    await click(host.querySelector('button[aria-label="Rotate right"]'))
    assert.deepEqual(JSON.parse(requests.find(([url]) => url.endsWith('/12/rotate'))[2]), { degrees: 90 })
    assert.match(host.textContent, /Rotation saved/)
    assert.ok(button('Two pages'))
    assert.ok(button('Start text recognition'))
  } finally { await cleanup() }
})

test('OCR polling survives a temporary status failure and observes completion', async () => {
  const originalSetInterval = dom.window.setInterval
  const originalClearInterval = dom.window.clearInterval
  const intervals = new Map()
  let nextIntervalId = 1
  dom.window.setInterval = (callback, delay) => {
    const timerId = nextIntervalId++
    intervals.set(timerId, { callback, delay })
    return timerId
  }
  dom.window.clearInterval = timerId => intervals.delete(timerId)

  const pages = [{ id: 12, position: 1, page_label: null, thumbnail_url: '/page-1.jpg' }]
  let jobReads = 0
  await mount(async url => {
    if (url === '/api/documents/7') return response({ id: 7, reference: 'ARCHIVE/7', authors: [], subjects: [], locations: [] })
    if (url === '/api/documents/7/images') return response(pages)
    if (url === '/api/ocr-jobs/7') {
      jobReads++
      if (jobReads === 1) return response({ status: 'pending', pages_done: 0, pages_total: 1, error: null })
      if (jobReads === 2) return response({ detail: 'Temporary server error' }, 503)
      pages[0].ocr_text = 'Recognized text'
      return response({ status: 'done', pages_done: 1, pages_total: 1, error: null })
    }
    if (url === '/api/locations') return response([])
    if (url === '/api/documents') return response({ items: [], total: 0, page: 1, page_size: 20 })
    throw new Error(`Unexpected request: ${url}`)
  })

  try {
    assert.equal(jobReads, 1)
    assert.match(host.textContent, /OCR status: Queued/)
    assert.equal(intervals.size, 1)
    assert.equal([...intervals.values()][0].delay, 3000)

    const pollOnce = async () => {
      const timer = [...intervals.values()][0]
      assert.ok(timer, 'OCR polling timer remains active')
      await act(async () => {
        timer.callback()
        await new Promise(resolve => setTimeout(resolve, 0))
      })
      await settle()
    }

    await pollOnce()
    assert.equal(jobReads, 2)
    assert.match(host.textContent, /OCR status: Status unavailable/)
    assert.equal(intervals.size, 1, 'temporary failure keeps polling active')

    await pollOnce()
    assert.equal(jobReads, 3)
    assert.match(host.textContent, /OCR status: Done/)
    assert.equal(intervals.size, 0, 'polling stops after the job completes')
  } finally {
    await cleanup()
    dom.window.setInterval = originalSetInterval
    dom.window.clearInterval = originalClearInterval
  }
})

function editorFetcher(pages, write) {
  return async (url, options = {}) => {
    if (options.method && options.method !== 'GET') return write(url, options)
    if (url === '/api/documents/7') return response({ id: 7, reference: 'ARCHIVE/7', authors: [], subjects: [], locations: [] })
    if (url === '/api/documents/7/images') return response(pages)
    if (url === '/api/ocr-jobs/7') return response({ status: 'done', pages_done: pages.length, pages_total: pages.length })
    if (url === '/api/locations') return response([])
    if (url === '/api/documents') return response({ items: [], total: 0, page: 1, page_size: 20 })
    return response(null, 404)
  }
}
// The transcript as shown: the line rows, or the plain-text box when that view is open.
function transcriptText() {
  const editor = host.querySelector('[aria-label="Edit image transcript"]')
  if (!editor) return null
  const plain = editor.querySelector('textarea[data-plain]')
  return plain ? plain.value : [...editor.querySelectorAll('ol[aria-label="Transcript lines"] textarea')].map(input => input.value).join('\n')
}
async function editTranscript(value) {
  if (!host.querySelector('[aria-label="Edit image transcript"] textarea[data-plain]')) await click(button('Plain text'))
  const input = host.querySelector('[aria-label="Edit image transcript"] textarea[data-plain]')
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
}

test('page deletion confirms, preserves failure, updates selected preview and handles final page', async () => {
  const pages = [
    { id: 12, position: 1, page_label: 'Cover', thumbnail_url: '/cover.jpg', ocr_text: 'Cover text' },
    { id: 13, position: 2, page_label: 'End', thumbnail_url: '/end.jpg', ocr_text: 'End text' },
  ]
  let fail = true, deletes = 0
  await mount(editorFetcher(pages, async (url, options) => {
    assert.equal(options.method, 'DELETE'); deletes++
    if (fail) return response(null, 503)
    pages.splice(pages.findIndex(page => url.endsWith(`/${page.id}`)), 1)
    pages.forEach((page, index) => { page.position = index + 1 })
    return response(null, 204)
  }))
  const originalConfirm = dom.window.confirm
  try {
    dom.window.confirm = () => false
    await click(button('Delete image'))
    assert.equal(deletes, 0)
    dom.window.confirm = originalConfirm
    await click(button('Delete image'))
    assert.equal(host.querySelector('[aria-label="Preview Image Cover"]').getAttribute('aria-pressed'), 'true')
    assert.match(host.textContent, /Image was not deleted.*Retry Delete image/)
    assert.match(host.textContent, /2 images/)
    fail = false
    await click(button('Delete image'))
    assert.match(host.textContent, /1 images/)
    assert.equal(host.querySelector('[aria-label="Preview Image Cover"]'), null)
    assert.equal(transcriptText(), 'End text')
    await click(button('Delete image'))
    assert.match(host.textContent, /0 images/)
    assert.match(host.textContent, /has no images/)
    assert.equal(transcriptText(), null)
  } finally { dom.window.confirm = originalConfirm; await cleanup() }
})

test('transcript save retains failures, warns before switching, and reloads persisted text', async () => {
  const pages = [
    { id: 12, position: 1, page_label: 'Cover', thumbnail_url: '/cover.jpg', ocr_text: 'OCR draft' },
    { id: 13, position: 2, page_label: 'End', thumbnail_url: '/end.jpg', ocr_text: null },
  ]
  let fail = true, writes = 0, resolveSave
  const fetcher = editorFetcher(pages, async (url, options) => {
    writes++
    assert.equal(url, '/api/documents/7/images/12/transcript')
    assert.equal(options.method, 'PUT')
    const payload = JSON.parse(options.body)
    assert.deepEqual(payload, { ocr_text: 'Corrected voyage', expected_text: 'OCR draft' })
    if (fail) return response(null, 503)
    await new Promise(resolve => { resolveSave = resolve })
    pages[0].ocr_text = payload.ocr_text
    return response(pages[0])
  })
  await mount(fetcher)
  const originalConfirm = dom.window.confirm
  try {
    assert.equal(transcriptText(), 'OCR draft')
    await editTranscript('Corrected voyage')
    const leave = new dom.window.Event('beforeunload', { cancelable: true })
    dom.window.dispatchEvent(leave)
    assert.equal(leave.defaultPrevented, true)
    dom.window.confirm = () => false
    await click(host.querySelector('[aria-label="Preview Image End"]'))
    assert.equal(transcriptText(), 'Corrected voyage')
    await click(button('Save transcript'))
    assert.equal(transcriptText(), 'Corrected voyage')
    assert.match(host.textContent, /Your edits are retained/)
    assert.equal(button('Delete image').disabled, true)
    fail = false
    await click(button('Save transcript'))
    assert.ok(button('Saving transcript…').disabled)
    await click(host.querySelector('[aria-label="Preview Image End"]'))
    assert.equal(transcriptText(), 'Corrected voyage')
    await act(async () => resolveSave())
    await settle()
    assert.equal(transcriptText(), 'Corrected voyage')
    assert.equal(button('Save transcript').disabled, true, 'The successfully saved transcript is no longer dirty')
    assert.equal(writes, 2)
    const savedLeave = new dom.window.Event('beforeunload', { cancelable: true })
    dom.window.dispatchEvent(savedLeave)
    assert.equal(savedLeave.defaultPrevented, false)
  } finally { dom.window.confirm = originalConfirm; await cleanup() }
  await mount(fetcher)
  try { assert.equal(transcriptText(), 'Corrected voyage') }
  finally { await cleanup() }
})

test('a verified transcript joins the OCR examples, stays in step when saved, and can be taken out', async () => {
  const pages = [{ id: 12, position: 1, page_label: 'Cover', thumbnail_url: '/cover.jpg', ocr_text: 'Geo: Cockburne Esq.' }]
  const writes = []
  let example = null
  const fetcher = async (url, options = {}) => {
    if (url.startsWith('/api/ocr-examples?')) return response(example ? [example] : [])
    if (options.method && options.method !== 'GET') {
      writes.push([options.method, url, options.body && JSON.parse(options.body)])
      if (url === '/api/ocr-examples/from-page') { example = { id: 3, name: 'ARCHIVE/7 · Cover', text: pages[0].ocr_text }; return response(example) }
      if (url === '/api/documents/7/images/12/transcript') { pages[0].ocr_text = JSON.parse(options.body).ocr_text; return response(pages[0]) }
      if (url === '/api/ocr-examples/3') { example = null; return response(null, 204) }
    }
    return editorFetcher(pages, () => response(null, 500))(url, options)
  }
  await mount(fetcher)
  const originalConfirm = dom.window.confirm
  const verified = () => host.querySelector('[aria-label="Edit image transcript"] input[type="checkbox"]')
  try {
    assert.equal(verified().checked, false)
    await click(verified())
    assert.deepEqual(writes.at(-1), ['POST', '/api/ocr-examples/from-page', { document_id: 7, image_id: 12 }])
    assert.equal(verified().checked, true)
    assert.match(host.textContent, /Added to the OCR examples/)

    // Saving a verified page's transcript also updates its example.
    await editTranscript('Geo: Cockburne Esq.\nSir')
    await click(button('Save transcript'))
    assert.deepEqual(writes.slice(-2).map(([method, url]) => [method, url]),
      [['PUT', '/api/documents/7/images/12/transcript'], ['POST', '/api/ocr-examples/from-page']])
    assert.equal(verified().checked, true, 'the page stays verified after saving')

    dom.window.confirm = () => true
    await click(verified())
    assert.deepEqual(writes.at(-1).slice(0, 2), ['DELETE', '/api/ocr-examples/3'])
    assert.equal(verified().checked, false)
  } finally { dom.window.confirm = originalConfirm; await cleanup() }
})
