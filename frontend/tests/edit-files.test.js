import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

let server, React, createRoot, act, EditFiles, root, host, dom
const originalFetch = globalThis.fetch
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
  for (const name of ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'Node', 'Event']) globalThis[name] = dom.window[name]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  dom.window.confirm = message => { confirmMessages.push(message); return true }
  React = await import('react'); ({ act } = React); ({ createRoot } = await import('react-dom/client'))
  server = await createServer({ configFile: false, plugins: [react()], server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
  ;({ default: EditFiles } = await server.ssrLoadModule('/src/components/EditFiles.jsx'))
})
after(async () => { globalThis.fetch = originalFetch; await server?.close(); dom?.window.close() })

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
    await click(host.querySelector('[aria-label="Delete document ARCHIVE/7"]'))
    assert.match(confirmMessages.at(-1), /ARCHIVE\/7/)
    assert.equal(requests.filter(([, method]) => method === 'DELETE').length, 0)

    dom.window.confirm = message => { confirmMessages.push(message); return true }
    await click(host.querySelector('[aria-label="Delete document ARCHIVE/7"]'))
    assert.equal(requests.filter(([, method]) => method === 'DELETE').length, 1)
    assert.match(host.textContent, /Document “ARCHIVE\/7” deleted/)
    assert.match(host.textContent, /No documents found/)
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
    assert.match(host.textContent, /Prepare crops, splits, and page order first/)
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

    const labels = host.querySelectorAll('input[placeholder="Page label, e.g. 6–7"]')
    await act(async () => {
      for (const [input, value] of [[labels[0], 'Front cover'], [labels[1], 'Endpaper']]) {
        Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, value)
        input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
      }
    })
    await click(button('Save all labels'))
    assert.deepEqual(requests.filter(([url, method]) => method === 'PATCH' && url.includes('/images/')).map(([url, , body]) => [url.split('/').at(-1), JSON.parse(body).page_label]), [
      ['12', 'Cover'], ['12', 'Front cover'], ['13', 'Endpaper'],
    ])
    assert.match(host.textContent, /All page labels saved/)

    await click(host.querySelector('[aria-label="Move Front cover later"]'))
    await click(button('Save page order'))
    assert.match(confirmMessages.at(-1), /OCR\/PDF processing.*searchable PDF/)
    const orderRequests = requests.filter(([, method, path]) => method === 'PUT' && path)
    assert.equal(orderRequests.length, 1)
    const put = requests.find(([url, method]) => url === '/api/documents/7/images/order' && method === 'PUT')
    assert.deepEqual(JSON.parse(put[2]), { image_ids: [13, 12] })

    assert.ok(button('Retry OCR'))
    await click(button('Retry OCR'))
    assert.ok(requests.some(([url, method]) => url === '/api/documents/7/complete-upload' && method === 'POST'))
    assert.match(host.textContent, /OCR status: Queued/)
    assert.match(host.textContent, /Page order and deletion wait for OCR to finish/)
    assert.equal(host.querySelector('[aria-label="Move Endpaper later"]').disabled, true)
    assert.equal(button('Delete page').disabled, true)
  } finally { await cleanup() }
})

test('large page lists mount nearby rows and still allow a distant page to be selected and reordered', async () => {
  const observers = []
  dom.window.IntersectionObserver = class {
    constructor(callback) { this.callback = callback; this.elements = new Set(); observers.push(this) }
    observe(element) { this.elements.add(element) }
    unobserve(element) { this.elements.delete(element) }
    disconnect() { this.elements.clear() }
    show(element) { this.callback([{ target: element, isIntersecting: true }]) }
    hide(element) { this.callback([{ target: element, isIntersecting: false }]) }
  }
  let pages = Array.from({ length: 80 }, (_, index) => ({
    id: index + 1, position: index + 1, page_label: null,
    thumbnail_url: `/api/documents/7/images/${index + 1}/file?variant=thumbnail&v=original`,
  }))
  const imageRequests = []
  let savedOrder
  await mount(async (url, options = {}) => {
    if (url === '/api/documents/7') return response({ id: 7, reference: 'ARCHIVE/7', authors: [], subjects: [], locations: [] })
    if (url === '/api/documents/7/images') return response(pages)
    if (url === '/api/ocr-jobs/7') return response({ status: 'done', pages_done: 80, pages_total: 80 })
    if (url === '/api/locations') return response([])
    if (url.startsWith('/api/documents?') || url === '/api/documents') return response({ items: [], total: 0, page: 1, page_size: 20 })
    if (url === '/api/documents/7/images/order' && options.method === 'PUT') {
      savedOrder = JSON.parse(options.body).image_ids
      pages = savedOrder.map((imageId, index) => ({ ...pages.find(page => page.id === imageId), position: index + 1 }))
      return response(pages)
    }
    if (url.includes('/file?')) { imageRequests.push(url); return response({}, 404) }
    throw new Error(`Unexpected request: ${options.method || 'GET'} ${url}`)
  })
  try {
    const rows = [...host.querySelectorAll('ol li')]
    assert.equal(rows.length, 80, 'all page positions remain in the scrollable list')
    assert.ok(rows[0].querySelector('[aria-label="Move 1 later"]'), 'the selected row is ready to edit')
    assert.equal(rows.filter(row => row.querySelector('[aria-label^="Move "]')).length, 1, 'off-screen controls stay unmounted')
    assert.ok(imageRequests.length < 10, 'off-screen thumbnails do not start image requests')

    const farRow = host.querySelector('#edit-page-7-70')
    await act(async () => observers.find(observer => observer.elements.has(farRow)).show(farRow))
    await settle()
    assert.ok(farRow.querySelector('[aria-label="Move 70 earlier"]'))
    assert.ok(imageRequests.some(url => url.includes('/images/70/file?variant=thumbnail')), 'the newly visible thumbnail is requested')
    await click(farRow.querySelector('[aria-label="Move 70 earlier"]'))
    await click(button('Save page order'))
    assert.equal(savedOrder.length, 80, 'reordering submits the complete page list')
    assert.deepEqual(savedOrder.slice(68, 71), [70, 69, 71])

    const refreshedFarRow = host.querySelector('#edit-page-7-70')
    await act(async () => observers.find(observer => observer.elements.has(refreshedFarRow)).hide(refreshedFarRow))
    assert.equal(refreshedFarRow.querySelector('button'), null, 'distant row controls unmount again')

    const galleryJump = host.querySelector('select')
    await act(async () => { galleryJump.value = '50'; galleryJump.dispatchEvent(new dom.window.Event('change', { bubbles: true })) })
    assert.equal(galleryJump.value, '50')
    assert.ok(host.querySelector('#edit-page-7-50 [aria-label^="Move "]'), 'gallery selection keeps the active row mounted')

    const jump = host.querySelector('ol').previousElementSibling.querySelector('select')
    await act(async () => { jump.value = '70'; jump.dispatchEvent(new dom.window.Event('change', { bubbles: true })) })
    assert.equal(jump.value, '70')
    assert.ok(host.querySelector('#edit-page-7-70 [aria-label^="Move "]'))
  } finally {
    await cleanup()
    delete dom.window.IntersectionObserver
  }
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
    assert.match(host.textContent, /Split position: 50%/)
    await click(button('× Close editor'))
    assert.equal(host.querySelector('form[aria-label="Edit image spread"]'), null)
    assert.equal(requests.filter(([, method]) => method === 'POST').length, 0, 'closing a draft sends no edit')
    await click(button('Crop / split / rotate'))
    await click(button('Create two pages'))
    assert.deepEqual(JSON.parse(requests.find(([url]) => url.endsWith('/12/split'))[2]), { fraction: 0.5 })
    assert.equal([...host.querySelectorAll('button')].filter(node => node.textContent.trim() === 'Undo split').length, 2)
    assert.equal(button('Undo split').disabled, false)
    assert.ok(host.querySelector('form[aria-label="Edit image spread-left"]'), 'saving keeps the image editor open')
    await click(button('Next image →'))
    assert.ok(host.querySelector('form[aria-label="Edit image spread-right"]'), 'the next page opens without closing the editor first')
    assert.ok(button('Start text recognition'))
  } finally { await cleanup() }
})

test('editor rotates a saved page and keeps the crop and split controls available', async () => {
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
    await click(button('Rotate 180°'))
    assert.deepEqual(JSON.parse(requests.find(([url]) => url.endsWith('/12/rotate'))[2]), { degrees: 180 })
    assert.match(host.textContent, /Orientation: 180° clockwise/)
    assert.ok(button('Create two pages'))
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
async function editTranscript(value) {
  const input = host.querySelector('[aria-label="Edit page transcript"] textarea')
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
    await click(button('Delete page'))
    assert.equal(deletes, 0)
    dom.window.confirm = originalConfirm
    await click(button('Delete page'))
    assert.equal(host.querySelector('[aria-label="Preview Page Cover"]').getAttribute('aria-pressed'), 'true')
    assert.match(host.textContent, /Page was not deleted.*Retry Delete page/)
    assert.match(host.textContent, /2 pages/)
    fail = false
    await click(button('Delete page'))
    assert.match(host.textContent, /1 pages/)
    assert.equal(host.querySelector('[aria-label="Preview Page Cover"]'), null)
    assert.equal(host.querySelector('textarea[id^=transcript]').value, 'End text')
    await click(button('Delete page'))
    assert.match(host.textContent, /0 pages/)
    assert.match(host.textContent, /no scanned pages/)
    assert.equal(host.querySelector('textarea[id^=transcript]'), null)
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
    assert.equal(host.querySelector('textarea[id^=transcript]').value, 'OCR draft')
    await editTranscript('Corrected voyage')
    const leave = new dom.window.Event('beforeunload', { cancelable: true })
    dom.window.dispatchEvent(leave)
    assert.equal(leave.defaultPrevented, true)
    dom.window.confirm = () => false
    await click(host.querySelector('[aria-label="Preview Page End"]'))
    assert.equal(host.querySelector('textarea[id^=transcript]').value, 'Corrected voyage')
    await click(button('Save transcript'))
    assert.equal(host.querySelector('textarea[id^=transcript]').value, 'Corrected voyage')
    assert.match(host.textContent, /Your edits are retained/)
    assert.equal(button('Delete page').disabled, true)
    fail = false
    await click(button('Save transcript'))
    assert.ok(button('Saving transcript…').disabled)
    await click(host.querySelector('[aria-label="Preview Page End"]'))
    assert.equal(host.querySelector('textarea[id^=transcript]').value, 'Corrected voyage')
    await act(async () => resolveSave())
    await settle()
    assert.match(host.textContent, /Transcript saved/)
    assert.equal(writes, 2)
    const savedLeave = new dom.window.Event('beforeunload', { cancelable: true })
    dom.window.dispatchEvent(savedLeave)
    assert.equal(savedLeave.defaultPrevented, false)
  } finally { dom.window.confirm = originalConfirm; await cleanup() }
  await mount(fetcher)
  try { assert.equal(host.querySelector('textarea[id^=transcript]').value, 'Corrected voyage') }
  finally { await cleanup() }
})
