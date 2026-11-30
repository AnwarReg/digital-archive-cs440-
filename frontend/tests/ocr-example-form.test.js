import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

// Optional OCR help when creating a document: notes, and an example of the handwriting chosen from
// the example library or uploaded with its exact text (which adds it to the library).
let server, React, act, createRoot, UploadPages, OcrExamplesPage, dom
const originalFetch = globalThis.fetch
const originalFormData = globalThis.FormData
const response = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) })
const settle = async () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })

before(async () => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/admin/' })
  for (const name of ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'Node', 'Event', 'File', 'Image']) globalThis[name] = dom.window[name]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react'); ({ act } = React); ({ createRoot } = await import('react-dom/client'))
  server = await createServer({ configFile: false, plugins: [react()], server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
  ;({ default: UploadPages } = await server.ssrLoadModule('/src/components/UploadPages.jsx'))
  ;({ default: OcrExamplesPage } = await server.ssrLoadModule('/src/components/OcrExamplesPage.jsx'))
})
after(async () => {
  globalThis.fetch = originalFetch
  globalThis.FormData = originalFormData
  await server?.close(); dom?.window.close()
})

const LIBRARY = [
  { id: 3, name: 'T 70/30 · DSC_0164', text: 'Geo: Cockburne Esq.\nSir Sometime ago', source_document_id: 2, source_image_id: 9, source_reference: 'T 70/30', document_count: 1 },
  { id: 4, name: 'Bell letters', text: 'Gentlemen', source_document_id: null, source_image_id: null, source_reference: null, document_count: 0 },
]

// Records what the page sends; `library` is the example library, `exampleStatus` answers an upload.
function fakeServer({ library = LIBRARY, exampleStatus = 201 } = {}) {
  const sent = []
  globalThis.FormData = class { constructor() { this.fields = {} } append(name, value) { this.fields[name] = value } }
  globalThis.fetch = async (url, options = {}) => {
    const method = options.method || 'GET'
    sent.push({ url, method, body: options.body })
    if (url === '/api/locations') return response([])
    if (url.startsWith('/api/documents?')) return response({ items: [], total: 0 })
    if (url === '/api/documents' && method === 'POST') return response({ id: 5, reference: 'T 99/1', authors: [], subjects: [], locations: [] }, 201)
    if (url === '/api/ocr-examples' && method === 'GET') return response(library)
    if (url === '/api/ocr-examples' && method === 'POST') return exampleStatus < 400
      ? response({ ...LIBRARY[1], id: 8, name: 'T 99/1 example' }, 201) : response({ detail: 'Use a JPEG, PNG, or NEF image for the example.' }, exampleStatus)
    if (/^\/api\/ocr-examples\/\d+$/.test(url) && method === 'PATCH') return response({ ...LIBRARY[0], ...JSON.parse(options.body), updated_at: 'later' })
    if (/^\/api\/ocr-examples\/\d+$/.test(url) && method === 'DELETE') return { ok: true, status: 204, json: async () => null }
    if (url.includes('/image')) return { ok: false, status: 404 }
    throw new Error(`Unexpected request: ${method} ${url}`)
  }
  return sent
}

async function render(Component = UploadPages, props = { route: {} }) {
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(React.createElement(Component, props)))
  await settle()
  return { host, root }
}

async function type(element, value) {
  const prototype = element.tagName === 'TEXTAREA' ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function chooseFile(host, name = 'half-page.jpg') {
  const input = host.querySelector('input[type="file"]:not([multiple])')
  Object.defineProperty(input, 'files', { configurable: true, value: [new File(['img'], name)] })
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
}

const button = (host, text) => [...host.querySelectorAll('button')].find(item => item.textContent.includes(text))
const click = async (host, text) => { await act(async () => button(host, text).click()); await settle() }
const textareaAfter = (host, label) => [...host.querySelectorAll('label')].find(item => item.textContent.includes(label)).querySelector('textarea')
const submit = async host => { await act(async () => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))); await settle() }
const posted = (sent, url) => sent.filter(request => request.url === url && request.method === 'POST')

test('an example chosen from the library goes with the new document, with its notes', async () => {
  const sent = fakeServer()
  const { host, root } = await render()
  try {
    await type(host.querySelector('input[type="text"]'), 'T 99/1')
    await type(textareaAfter(host, 'Notes for text recognition'), '  Names: Melvil  ')
    await click(host, 'T 70/30 · DSC_0164')
    assert.match(host.textContent, /Geo: Cockburne Esq\./, 'the chosen example shows its text')
    await submit(host)

    const body = JSON.parse(posted(sent, '/api/documents')[0].body)
    assert.equal(body.ocr_notes, 'Names: Melvil')
    assert.equal(body.ocr_example_id, 3)
    assert.equal(posted(sent, '/api/ocr-examples').length, 0, 'nothing new is uploaded')
    assert.match(host.textContent, /Document created/)
  } finally { await act(async () => root.unmount()); host.remove() }
})

test('a new example is added to the library first and the document is created linked to it', async () => {
  const sent = fakeServer()
  const { host, root } = await render()
  try {
    await type(host.querySelector('input[type="text"]'), 'T 99/1')
    await click(host, 'Upload new')
    await chooseFile(host)
    await type(textareaAfter(host, 'Its exact text'), 'Gentlemen\nI wrote you')
    await submit(host)

    const upload = posted(sent, '/api/ocr-examples')[0]
    assert.equal(upload.body.fields.text, 'Gentlemen\nI wrote you')
    assert.equal(upload.body.fields.name, 'T 99/1 example')
    assert.equal(upload.body.fields.file.name, 'half-page.jpg')
    assert.ok(sent.indexOf(upload) < sent.indexOf(posted(sent, '/api/documents')[0]))
    assert.equal(JSON.parse(posted(sent, '/api/documents')[0].body).ocr_example_id, 8)
  } finally { await act(async () => root.unmount()); host.remove() }
})

test('with an empty library the example is uploaded, and both image and text are needed', async () => {
  const sent = fakeServer({ library: [] })
  const { host, root } = await render()
  try {
    assert.equal(button(host, 'Choose from examples'), undefined)
    await type(host.querySelector('input[type="text"]'), 'T 99/1')
    await chooseFile(host)
    await submit(host)

    assert.match(host.textContent, /Add both the example image and its exact text/)
    assert.equal(sent.some(request => request.method === 'POST'), false)
  } finally { await act(async () => root.unmount()); host.remove() }
})

test('if the new example cannot be saved, the document is not created and the editor is told', async () => {
  const sent = fakeServer({ exampleStatus: 415 })
  const { host, root } = await render()
  try {
    await type(host.querySelector('input[type="text"]'), 'T 99/1')
    await click(host, 'Upload new')
    await chooseFile(host, 'scan.tiff')
    await type(textareaAfter(host, 'Its exact text'), 'Gentlemen')
    await submit(host)

    assert.match(host.textContent, /Use a JPEG, PNG, or NEF image/)
    assert.equal(posted(sent, '/api/documents').length, 0)
  } finally { await act(async () => root.unmount()); host.remove() }
})

test('the examples page lists, corrects and removes examples', async () => {
  const sent = fakeServer()
  const confirm = dom.window.confirm
  dom.window.confirm = () => true
  globalThis.window.confirm = dom.window.confirm
  const { host, root } = await render(OcrExamplesPage, {})
  try {
    assert.match(host.textContent, /2 examples/)
    assert.match(host.textContent, /From T 70\/30 · Used by 1 document/)
    const first = host.querySelector('form[aria-label="Example T 70/30 · DSC_0164"]')
    await type(first.querySelector('textarea'), 'Geo: Cockburne Esq.\nSir, sometime ago')
    await act(async () => first.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await settle()
    const patch = sent.find(request => request.method === 'PATCH')
    assert.equal(patch.url, '/api/ocr-examples/3')
    assert.equal(JSON.parse(patch.body).text, 'Geo: Cockburne Esq.\nSir, sometime ago')

    const second = host.querySelector('form[aria-label="Example Bell letters"]')
    await act(async () => [...second.querySelectorAll('button')].find(item => item.textContent === 'Remove').click())
    await settle()
    assert.ok(sent.some(request => request.method === 'DELETE' && request.url === '/api/ocr-examples/4'))
    assert.equal(host.querySelector('form[aria-label="Example Bell letters"]'), null)
  } finally { await act(async () => root.unmount()); host.remove(); dom.window.confirm = confirm }
})
