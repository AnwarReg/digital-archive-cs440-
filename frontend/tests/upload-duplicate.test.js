import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

let server, React, act, createRoot, UploadPages, useUploadQueue, dom, root, host
const originalFetch = globalThis.fetch
const originalXHR = globalThis.XMLHttpRequest
const originalFormData = globalThis.FormData
const existing = { id: 1, reference: 'T 70/30', authors: [], subjects: [], locations: [] }
const response = (body, status = 200) => ({ ok: status < 400, status, json: async () => body })
const settle = async () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })

before(async () => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/admin/' })
  for (const name of ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'Node', 'Event', 'File', 'Image']) globalThis[name] = dom.window[name]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react'); ({ act } = React); ({ createRoot } = await import('react-dom/client'))
  server = await createServer({ configFile: false, plugins: [react()], server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
  ;({ default: UploadPages } = await server.ssrLoadModule('/src/components/UploadPages.jsx'))
  ;({ useUploadQueue } = await server.ssrLoadModule('/src/hooks/useUploadQueue.js'))
})
after(async () => {
  globalThis.fetch = originalFetch
  globalThis.XMLHttpRequest = originalXHR
  globalThis.FormData = originalFormData
  await server?.close(); dom?.window.close()
})

test('a duplicate reference offers the saved document and uploads the selected image there', async () => {
  const requests = []
  globalThis.fetch = async (url, options = {}) => {
    requests.push([url, options.method || 'GET'])
    if (url === '/api/locations') return response([])
    if (url.startsWith('/api/documents?')) return response({ items: [existing], total: 1 })
    if (url === '/api/documents' && options.method === 'POST') return response({}, 409)
    if (url === '/api/documents/1/images') return response([
      { id: 1, filename: 'DSC_0359', position: 1 },
      { id: 2, filename: 'DSC_0363_flipped', position: 2 },
    ])
    if (url === '/api/ocr-jobs/1') return response({}, 404)
    throw new Error(`Unexpected request: ${options.method || 'GET'} ${url}`)
  }
  globalThis.FormData = class { append() {} }
  globalThis.XMLHttpRequest = class {
    upload = {}
    open(method, url) { requests.push([url, method]) }
    setRequestHeader() {}
    send() {
      this.status = 201
      this.responseText = JSON.stringify({ id: 3, filename: 'DSC_0205', position: 3 })
      this.onload()
    }
  }
  host = document.createElement('div'); document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(React.createElement(UploadPages, { route: {} })))
  await settle()
  try {
    // Keep the chosen scan in the tray when document creation reports the conflict.
    const imageInput = host.querySelector('input[type="file"][multiple]')
    Object.defineProperty(imageInput, 'files', { configurable: true, value: [new File(['scan'], 'DSC_0205.nef')] })
    await act(async () => imageInput.dispatchEvent(new Event('change', { bubbles: true })))
    const reference = host.querySelector('input[type="text"]')
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(reference, 'T 70/30')
      reference.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await settle()
    assert.match(host.textContent, /T 70\/30 is already in the collection/)
    assert.match(host.textContent, /DSC_0205\.nef/)
    const reuse = [...host.querySelectorAll('button')].find(button => button.textContent.includes('to existing archive'))
    assert.ok(reuse)
    await act(async () => reuse.click())
    await settle()
    assert.ok(requests.some(([url, method]) => url === '/api/documents/1/images' && method === 'POST'))
    assert.equal(requests.filter(([url, method]) => url === '/api/documents' && method === 'POST').length, 1)
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

test('upload editor keeps each change at once and can switch images', async () => {
  const createObjectURL = URL.createObjectURL
  const revokeObjectURL = URL.revokeObjectURL
  URL.createObjectURL = file => `blob:${file.name}`
  URL.revokeObjectURL = () => {}
  globalThis.fetch = async url => {
    if (url === '/api/locations') return response([])
    if (url.startsWith('/api/documents?')) return response({ items: [], total: 0 })
    throw new Error(`Unexpected request: GET ${url}`)
  }
  host = document.createElement('div'); document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(React.createElement(UploadPages, { route: {} })))
  await settle()
  try {
    const imageInput = host.querySelector('input[type="file"][multiple]')
    Object.defineProperty(imageInput, 'files', { configurable: true, value: [
      new File(['left'], 'first.jpg'), new File(['right'], 'second.jpg'),
    ] })
    await act(async () => imageInput.dispatchEvent(new Event('change', { bubbles: true })))
    const cropButtons = [...host.querySelectorAll('button')].filter(button => button.textContent === 'Crop / split / rotate')
    await act(async () => cropButtons[0].click())
    await act(async () => host.querySelector('button[aria-label="Rotate right"]').click())
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Two pages').click())
    await settle()
    // No save step before upload: each choice is kept as soon as it is made.
    assert.ok(host.querySelector('form[aria-label="Edit image first.jpg"]'))
    assert.match(host.textContent, /Kept\. It is applied when the images are uploaded/)
    assert.match(host.textContent, /Turned 90° · two pages/)
    assert.equal([...host.querySelectorAll('button')].some(button => /Save adjustment|Clear adjustments/.test(button.textContent)), false)
    const next = [...host.querySelectorAll('button')].find(button => button.textContent === 'Next image →')
    await act(async () => next.click())
    assert.ok(host.querySelector('form[aria-label="Edit image second.jpg"]'))
  } finally {
    await act(async () => root.unmount())
    host.remove()
    URL.createObjectURL = createObjectURL
    URL.revokeObjectURL = revokeObjectURL
  }
})

test('uploaded split pages expose one OCR action on Add documents', async () => {
  const requests = []
  globalThis.fetch = async (url, options = {}) => {
    requests.push([url, options.method || 'GET'])
    if (url === '/api/documents/9') return response({ id: 9, reference: 'T 70/30', authors: [], subjects: [], locations: [] })
    if (url === '/api/documents/9/images') return response([
      { id: 10, filename: 'DSC_0205-left', position: 1, split_id: 'pair' },
      { id: 11, filename: 'DSC_0205-right', position: 2, split_id: 'pair' },
    ])
    if (url === '/api/ocr-jobs/9') return response({}, 404)
    if (url === '/api/locations') return response([])
    if (url.includes('/file?variant=full')) return response({}, 404)
    throw new Error(`Unexpected request: ${options.method || 'GET'} ${url}`)
  }
  host = document.createElement('div'); document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(React.createElement(UploadPages, { route: { id: '9' } })))
  await settle()
  try {
    const review = host.querySelector('#upload-page-review')
    assert.ok(review, 'review stays on the Add documents screen')
    const startButtons = [...review.querySelectorAll('button')].filter(button => button.textContent === 'Start text recognition')
    assert.equal(startButtons.length, 1)
    assert.ok(startButtons[0].compareDocumentPosition(review.querySelector('figure')) & Node.DOCUMENT_POSITION_FOLLOWING)
    assert.match(review.textContent, /DSC_0205-left/)
    assert.match(review.textContent, /DSC_0205-right/)
    assert.equal(requests.filter(([, method]) => method === 'POST').length, 0, 'review does not start OCR automatically')
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

test('a successful page keeps its crop and split through another page upload retry', async () => {
  const createObjectURL = URL.createObjectURL
  const revokeObjectURL = URL.revokeObjectURL
  URL.createObjectURL = file => `blob:${file.name}`
  URL.revokeObjectURL = () => {}
  const stored = []
  const adjustments = []
  let secondAttempts = 0
  globalThis.fetch = async (url, options = {}) => {
    if (url === '/api/documents/9/images') return response([...stored])
    if (url === '/api/ocr-jobs/9') return response({}, 404)
    if (url.endsWith('/rotate') || url.endsWith('/crop') || url.endsWith('/split')) {
      adjustments.push([url, JSON.parse(options.body)])
      return response({})
    }
    throw new Error(`Unexpected request: ${options.method || 'GET'} ${url}`)
  }
  globalThis.FormData = class { append(name, value) { this[name] = value } }
  globalThis.XMLHttpRequest = class {
    upload = {}
    open(_method, url) { this.url = url }
    setRequestHeader() {}
    send(form) {
      // Only the second file fails once; the first file is never uploaded twice.
      const second = form.file.name === 'second.jpg'
      this.status = second && secondAttempts++ === 0 ? 503 : 201
      const page = { id: second ? 22 : 21, filename: second ? 'second' : 'first', position: second ? 2 : 1 }
      if (this.status === 201) stored.push(page)
      this.responseText = JSON.stringify(this.status === 201 ? page : { detail: 'Temporary failure' })
      this.onload()
    }
  }
  let queue
  function Harness() {
    const state = useUploadQueue()
    React.useEffect(() => { queue = state })
    return null
  }
  host = document.createElement('div'); document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(React.createElement(Harness)))
  try {
    await act(async () => queue.add([new File(['a'], 'first.jpg'), new File(['b'], 'second.jpg')]))
    const crop = { left: 0.1, top: 0.1, right: 0.9, bottom: 0.9 }
    await act(async () => queue.prepare('first', { rotation: 180, crop, split: 0.5 }))

    await act(async () => queue.upload(9))
    assert.deepEqual(queue.items.map(item => item.status), ['uploaded', 'failed'])
    assert.deepEqual(adjustments, [], 'preparation waits for the failed upload')

    await act(async () => queue.retryFailed(9))
    assert.deepEqual(queue.items.map(item => item.status), ['uploaded', 'uploaded'])
    assert.equal(queue.completion.state, 'saved')
    assert.deepEqual(adjustments, [
      ['/api/documents/9/images/21/rotate', { degrees: 180 }],
      ['/api/documents/9/images/21/crop', crop],
      ['/api/documents/9/images/21/split', { fraction: 0.5 }],
    ])
    assert.equal(stored.length, 2)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    URL.createObjectURL = createObjectURL
    URL.revokeObjectURL = revokeObjectURL
  }
})

// Before upload there is no save step: what the editor shows is what is applied after upload.
async function trayRun(steps) {
  const createObjectURL = URL.createObjectURL
  const revokeObjectURL = URL.revokeObjectURL
  URL.createObjectURL = file => `blob:${file.name}`
  URL.revokeObjectURL = () => {}
  const adjustments = []
  globalThis.fetch = async (url, options = {}) => {
    const method = options.method || 'GET'
    if (url === '/api/locations') return response([])
    if (url.startsWith('/api/documents?')) return response({ items: [], total: 0 })
    if (url === '/api/documents' && method === 'POST') return response({ id: 9, reference: 'T 70/31', authors: [], subjects: [], locations: [] }, 201)
    if (/\/(rotate|crop|split)$/.test(url)) { adjustments.push([url, JSON.parse(options.body)]); return response([{ id: 90 }, { id: 91 }]) }
    if (url.startsWith('/api/documents/9/images')) return response([])
    if (url === '/api/ocr-jobs/9') return response({}, 404)
    if (url.includes('/file?')) return response({}, 404)
    return response([])
  }
  globalThis.FormData = class { append(name, value) { this[name] = value } }
  globalThis.XMLHttpRequest = class {
    upload = {}
    open() {}
    setRequestHeader() {}
    send(form) {
      this.status = 201
      this.responseText = JSON.stringify({ id: form.file.name === 'DSC_0372.jpg' ? 40 : 41, filename: form.file.name.replace(/\.jpg$/, ''), position: 1 })
      this.onload()
    }
  }
  host = document.createElement('div'); document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(React.createElement(UploadPages, { route: {} })))
  await settle()
  const click = async label => act(async () => ([...host.querySelectorAll('button')].find(item => item.textContent === label)
    || host.querySelector(`button[aria-label="${label}"]`)).click())
  try {
    const imageInput = host.querySelector('input[type="file"][multiple]')
    Object.defineProperty(imageInput, 'files', { configurable: true, value: [new File(['a'], 'DSC_0372.jpg'), new File(['b'], 'DSC_0373.jpg')] })
    await act(async () => imageInput.dispatchEvent(new Event('change', { bubbles: true })))
    await click('Crop / split / rotate')
    await steps({ click })
    const reference = host.querySelector('input[type="text"]')
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(reference, 'T 70/31')
      reference.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await settle()
    return adjustments
  } finally {
    await act(async () => root.unmount())
    host.remove()
    URL.createObjectURL = createObjectURL
    URL.revokeObjectURL = revokeObjectURL
  }
}

test('a turn and split chosen in the open editor are applied after upload, with no save step', async () => {
  const adjustments = await trayRun(async ({ click }) => {
    await click('Rotate right')
    await click('Rotate right')
    await click('Two pages')
  })
  assert.deepEqual(adjustments, [
    ['/api/documents/9/images/40/rotate', { degrees: 180 }],
    ['/api/documents/9/images/40/split', { fraction: 0.5 }],
  ])
})

test('choices stay with each image when switching; Reset removes one', async () => {
  const adjustments = await trayRun(async ({ click }) => {
    await click('Two pages')
    await click('Next image →')
    await click('Rotate left')
    await click('Reset')
    await click('Done')
  })
  assert.deepEqual(adjustments, [['/api/documents/9/images/40/split', { fraction: 0.5 }]])
})
