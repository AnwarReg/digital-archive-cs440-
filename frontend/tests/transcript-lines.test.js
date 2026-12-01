import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

// Transcripts edited line by line keep each line's place on the scan, and the reader still
// points lines out on a corrected page.
let server, React, act, createRoot, PageText, TranscriptEditor, dom
const originalFetch = globalThis.fetch
const response = (body, status = 200) => ({ ok: status < 400, status, json: async () => structuredClone(body), blob: async () => new Blob() })
const settle = async () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })

before(async () => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
  for (const name of ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'Node', 'Event', 'KeyboardEvent', 'getComputedStyle']) globalThis[name] = dom.window[name]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  dom.window.HTMLElement.prototype.scrollTo = () => {}
  window.matchMedia = query => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })
  React = await import('react'); ({ act } = React); ({ createRoot } = await import('react-dom/client'))
  server = await createServer({ configFile: false, plugins: [react()], server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
  ;({ default: PageText } = await server.ssrLoadModule('/src/components/PageText.jsx'))
  ;({ default: TranscriptEditor } = await server.ssrLoadModule('/src/components/TranscriptEditor.jsx'))
})
after(async () => { globalThis.fetch = originalFetch; await server?.close(); dom?.window.close() })

async function render(Component, props) {
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(React.createElement(Component, props)))
  await settle()
  return { host, done: async () => { await act(async () => root.unmount()); host.remove() } }
}

const lines = () => [
  { text: 'Received salt', bbox: [10, 20, 300, 60], outline: null },
  { text: 'six barrels', bbox: [10, 70, 300, 110], outline: null },
]

test('the reader points out the lines of a corrected page, but not a line an editor added', async () => {
  const page = { id: 1, ocr_corrected: true, ocr_text: 'Received salt\nadded by hand\nsix barrels',
    text_lines: [lines()[0], { text: 'added by hand', bbox: null, outline: null }, lines()[1]] }
  const { host, done } = await render(PageText, { page, label: 'Page 1', onHoverLine() {}, onPickLine() {} })
  try {
    const items = [...host.querySelectorAll('ol li')]
    assert.deepEqual(items.map(item => item.textContent), ['Received salt', 'added by hand', 'six barrels'])
    assert.equal(items[0].tabIndex, 0, 'a placed line can be pointed out')
    assert.equal(items[1].hasAttribute('tabindex'), false, 'an added line has no place on the scan')
    assert.match(host.textContent, /Checked by an archive editor/)
  } finally { await done() }
})

test('lines are edited in place, split with Enter, joined with Backspace and saved as text', async () => {
  const sent = []
  globalThis.fetch = async (url, options = {}) => {
    if (url.startsWith('/api/ocr-examples')) return response([])
    if (url.endsWith('/transcript') && options.method === 'PUT') {
      const body = JSON.parse(options.body)
      sent.push(body)
      return response({ id: 5, ocr_text: body.ocr_text, ocr_corrected: true, text_lines: [lines()[0], { text: 'six barrels of beef', bbox: [10, 70, 300, 110], outline: null }] })
    }
    return response({}, 404)
  }
  const page = { id: 5, position: 1, ocr_text: 'Received salt\nsix barrels', text_lines: lines() }
  const dirty = []
  const { host, done } = await render(TranscriptEditor, { documentId: 7, page, imageUrl: '/scan.jpg', onDirty: value => dirty.push(value), onSaved() {}, onBusy() {} })
  const inputs = () => [...host.querySelectorAll('ol[aria-label="Transcript lines"] textarea')]
  const type = async (input, value) => act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  const press = async (input, key, at) => act(async () => {
    input.setSelectionRange(at, at)
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles: true }))
  })
  try {
    assert.deepEqual(inputs().map(input => input.value), ['Received salt', 'six barrels'])
    assert.equal(host.querySelectorAll('[aria-label^="Zoom to line"]').length, 2, 'placed lines can be found on the scan')

    await type(inputs()[1], 'six barrels of beef')
    await press(inputs()[0], 'Enter', 'Received'.length)
    assert.deepEqual(inputs().map(input => input.value), ['Received', ' salt', 'six barrels of beef'])
    await press(inputs()[1], 'Backspace', 0)
    assert.deepEqual(inputs().map(input => input.value), ['Received salt', 'six barrels of beef'])

    await act(async () => inputs()[1].closest('li').querySelector('[aria-label="Add a line after line 2"]').click())
    await type(inputs()[2], 'Rum')
    await act(async () => host.querySelector('[aria-label="Remove line 3"]').click())
    assert.deepEqual(inputs().map(input => input.value), ['Received salt', 'six barrels of beef'])
    assert.equal(dirty.at(-1), true)

    await act(async () => [...host.querySelectorAll('button')].find(node => node.textContent === 'Save transcript').click())
    await settle()
    assert.deepEqual(sent, [{ ocr_text: 'Received salt\nsix barrels of beef', expected_text: 'Received salt\nsix barrels' }])
    assert.equal(dirty.at(-1), false, 'saved text is no longer a draft')
    assert.match(host.textContent, /Transcript saved/)
  } finally { await done() }
})
