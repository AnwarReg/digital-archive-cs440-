import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

let server, React, act, createRoot, UploadPages, dom
const originalFetch = globalThis.fetch
const response = (body, status = 200) => ({ ok: status < 400, status, json: async () => structuredClone(body) })
const settle = async () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })

before(async () => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/admin/' })
  for (const name of ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'Node', 'Event']) globalThis[name] = dom.window[name]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react'); ({ act } = React); ({ createRoot } = await import('react-dom/client'))
  server = await createServer({ configFile: false, plugins: [react()], server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
  ;({ default: UploadPages } = await server.ssrLoadModule('/src/components/UploadPages.jsx'))
})

after(async () => { globalThis.fetch = originalFetch; await server?.close(); dom?.window.close() })

test('saving page A preserves page B unsaved crop through the page-list refresh', async () => {
  const full = () => ({ crop: [0, 0, 1, 1], split_x: null })
  const pages = [
    { id: 1, filename: 'page-a', position: 1, page_label: null, ocr_region: full() },
    { id: 2, filename: 'page-b', position: 2, page_label: null, ocr_region: full() },
  ]
  const saved = []
  globalThis.fetch = async (url, options = {}) => {
    if (url === '/api/documents/7') return response({ id: 7, reference: 'DOC-7', authors: [], subjects: [], locations: [] })
    if (url === '/api/documents/7/images' && options.method === 'GET') return response(pages)
    if (url === '/api/ocr-jobs/7') return response({}, 404)
    if (url === '/api/locations') return response([])
    if (url.endsWith('/file')) return response({}, 404)
    if (url.endsWith('/ocr-region') && options.method === 'PUT') {
      const imageId = Number(url.split('/').at(-2))
      const region = JSON.parse(options.body)
      saved.push([imageId, region])
      pages.find(page => page.id === imageId).ocr_region = region
      return response(pages.find(page => page.id === imageId))
    }
    throw new Error(`Unexpected request: ${options.method || 'GET'} ${url}`)
  }

  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(React.createElement(UploadPages, { route: { id: '7' } })))
  const advanced = host.querySelector('details')
  assert.ok(advanced)
  assert.equal(host.querySelectorAll('img[alt^="Review "]').length, 0, 'closed optional panel does not load OCR previews')
  await act(async () => advanced.querySelector('summary').click())
  await settle()
  const article = name => [...host.querySelectorAll('article')].find(node => node.textContent.includes(name))
  const save = name => [...article(name).querySelectorAll('button')].find(button => button.textContent === 'Save this image')
  async function setLeft(name, value) {
    const input = article(name).querySelector('input[type="number"]')
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, String(value))
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  try {
    for (let attempt = 0; attempt < 5 && !article('page-b'); attempt++) await settle()
    assert.ok(article('page-b'), `Both images should load: ${host.textContent}`)
    // Edit B first, then save A; fetching fresh page objects must not replace B's draft.
    await setLeft('page-b', 15)
    await act(async () => advanced.querySelector('summary').click())
    assert.equal(advanced.open, true, 'unsaved crop keeps the panel open')
    const pageBInput = article('page-b').querySelector('input[type="number"]')
    await setLeft('page-a', 5)
    await act(async () => save('page-a').click())
    await settle()
    assert.equal(article('page-a').querySelector('input[type="number"]').value, '5')
    assert.equal(article('page-b').querySelector('input[type="number"]'), pageBInput)
    assert.equal(article('page-b').querySelector('input[type="number"]').value, '15')
    assert.match(article('page-b').textContent, /Unsaved changes/)

    await act(async () => save('page-b').click())
    assert.deepEqual(saved.map(([id, region]) => [id, region.crop[0]]), [[1, 0.05], [2, 0.15]])
    await act(async () => advanced.querySelector('summary').click())
    await settle()
    assert.equal(host.querySelectorAll('img[alt^="Review "]').length, 0, 'closing the clean panel releases OCR previews')
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
