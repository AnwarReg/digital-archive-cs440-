import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

// Optional OCR help when creating a document: notes, and an example image with its exact text.
let server, React, act, createRoot, UploadPages, dom
const originalFetch = globalThis.fetch
const originalFormData = globalThis.FormData
const response = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) })
const settle = async () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })

before(async () => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/admin/' })
  for (const name of ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'Node', 'Event', 'File']) globalThis[name] = dom.window[name]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react'); ({ act } = React); ({ createRoot } = await import('react-dom/client'))
  server = await createServer({ configFile: false, plugins: [react()], server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
  ;({ default: UploadPages } = await server.ssrLoadModule('/src/components/UploadPages.jsx'))
})
after(async () => {
  globalThis.fetch = originalFetch
  globalThis.FormData = originalFormData
  await server?.close(); dom?.window.close()
})

// Records what the form sends; `exampleStatus` is the answer to the example upload.
function fakeServer({ exampleStatus = 201 } = {}) {
  const sent = []
  globalThis.FormData = class { constructor() { this.fields = {} } append(name, value) { this.fields[name] = value } }
  globalThis.fetch = async (url, options = {}) => {
    const method = options.method || 'GET'
    sent.push({ url, method, body: options.body })
    if (url === '/api/locations') return response([])
    if (url.startsWith('/api/documents?')) return response({ items: [], total: 0 })
    if (url === '/api/documents' && method === 'POST') return response({ id: 5, reference: 'T 99/1', authors: [], subjects: [], locations: [] }, 201)
    if (url === '/api/documents/5/ocr-example') return exampleStatus < 400 ? response({ id: 5, has_ocr_example: true }, 201) : response({ detail: 'Use a JPEG, PNG, or NEF image for the example.' }, exampleStatus)
    throw new Error(`Unexpected request: ${method} ${url}`)
  }
  return sent
}

async function render() {
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(React.createElement(UploadPages, { route: {} })))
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

async function chooseExample(host, name = 'half-page.jpg') {
  const input = host.querySelector('input[type="file"]:not([multiple])')
  Object.defineProperty(input, 'files', { configurable: true, value: [new File(['img'], name)] })
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
}

const textareaAfter = (host, label) => [...host.querySelectorAll('label')].find(item => item.textContent.includes(label)).querySelector('textarea')
const submit = async host => { await act(async () => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))); await settle() }

test('notes go with the new document and the example is uploaded right after it', async () => {
  const sent = fakeServer()
  const { host, root } = await render()
  try {
    await type(host.querySelector('input[type="text"]'), 'T 99/1')
    await type(textareaAfter(host, 'Notes for text recognition'), '  Names: Melvil  ')
    await chooseExample(host)
    await type(textareaAfter(host, 'Its exact text'), 'Gentlemen\nI wrote you')
    await submit(host)

    const create = sent.find(request => request.url === '/api/documents' && request.method === 'POST')
    assert.equal(JSON.parse(create.body).ocr_notes, 'Names: Melvil')
    const example = sent.find(request => request.url === '/api/documents/5/ocr-example')
    assert.equal(example.method, 'POST')
    assert.equal(example.body.fields.text, 'Gentlemen\nI wrote you')
    assert.equal(example.body.fields.file.name, 'half-page.jpg')
    assert.match(host.textContent, /Document created/)
  } finally { await act(async () => root.unmount()); host.remove() }
})

test('without notes or an example, nothing extra is sent', async () => {
  const sent = fakeServer()
  const { host, root } = await render()
  try {
    await type(host.querySelector('input[type="text"]'), 'T 99/1')
    await submit(host)

    const create = sent.find(request => request.url === '/api/documents' && request.method === 'POST')
    assert.equal('ocr_notes' in JSON.parse(create.body), false)
    assert.equal(sent.some(request => request.url.endsWith('/ocr-example')), false)
  } finally { await act(async () => root.unmount()); host.remove() }
})

test('an example image needs its text before anything is created', async () => {
  const sent = fakeServer()
  const { host, root } = await render()
  try {
    await type(host.querySelector('input[type="text"]'), 'T 99/1')
    await chooseExample(host)
    await submit(host)

    assert.match(host.textContent, /Add both the example image and its exact text/)
    assert.equal(sent.some(request => request.method === 'POST'), false)
  } finally { await act(async () => root.unmount()); host.remove() }
})

test('if the example cannot be saved, the document still is and the editor is told', async () => {
  fakeServer({ exampleStatus: 415 })
  const { host, root } = await render()
  try {
    await type(host.querySelector('input[type="text"]'), 'T 99/1')
    await chooseExample(host, 'scan.tiff')
    await type(textareaAfter(host, 'Its exact text'), 'Gentlemen')
    await submit(host)

    assert.match(host.textContent, /Document created/)
    assert.match(host.textContent, /OCR example could not be saved: Use a JPEG, PNG, or NEF image/)
  } finally { await act(async () => root.unmount()); host.remove() }
})
