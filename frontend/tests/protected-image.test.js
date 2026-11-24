import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

test('preview requests defer, clean up, report errors, and keep full viewers eager', async () => {
  const dom = new JSDOM('<html><body></body></html>')
  for (const name of ['window', 'document', 'HTMLElement', 'Node', 'Event']) globalThis[name] = dom.window[name]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const React = await import('react'), { act } = React
  const { createRoot } = await import('react-dom/client')
  const server = await createServer({ configFile: false, plugins: [react()], server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
  const Image = (await server.ssrLoadModule('/src/components/ProtectedImage.jsx')).default
  const saved = { fetch: globalThis.fetch, observer: globalThis.IntersectionObserver, create: URL.createObjectURL, revoke: URL.revokeObjectURL }
  let observer, requests = [], revoked = [], errors = 0, loads = 0
  globalThis.IntersectionObserver = class {
    constructor(callback) { this.callback = callback; observer = this }
    observe(element) { this.element = element }
    disconnect() { this.disconnected = true }
  }
  URL.createObjectURL = () => 'blob:test'
  URL.revokeObjectURL = url => revoked.push(url)
  globalThis.fetch = async (url, options) => { requests.push({ url, options }); return { ok: true, blob: async () => new Blob(['image']) } }
  const host = document.createElement('div'); document.body.append(host)
  let root = createRoot(host)
  const render = props => act(async () => root.render(React.createElement(Image, props)))
  try {
    await render({ src: '/api/thumb', loading: 'lazy', onLoad: () => loads++ })
    assert.equal(requests.length, 0)
    await act(async () => host.querySelector('img').dispatchEvent(new Event('load')))
    assert.equal(loads, 0)
    await act(async () => observer.callback([{ isIntersecting: false }]))
    assert.equal(requests.length, 0)
    await act(async () => observer.callback([{ isIntersecting: true }]))
    assert.equal(requests.length, 1)
    assert.equal(observer.disconnected, true)
    assert.equal(host.querySelector('img').src, 'blob:test')
    await act(async () => root.unmount())
    assert.equal(requests[0].options.signal.aborted, true)
    assert.deepEqual(revoked, ['blob:test'])
    root = createRoot(host)
    await render({ src: '/api/unseen', loading: 'lazy' })
    await act(async () => root.unmount())
    assert.equal(observer.disconnected, true)
    assert.equal(requests.length, 1)
    root = createRoot(host)
    globalThis.fetch = async (url, options) => { requests.push({ url, options }); return new Promise(() => {}) }
    await render({ src: '/api/full' })
    assert.equal(requests.at(-1).url, '/api/full')
    await act(async () => root.unmount())
    assert.equal(requests.at(-1).options.signal.aborted, true)
    root = createRoot(host)
    delete globalThis.IntersectionObserver
    globalThis.fetch = async () => ({ ok: false, status: 404 })
    await render({ src: '/api/missing', loading: 'lazy', onError: () => errors++ })
    assert.equal(errors, 1)
    globalThis.fetch = async () => ({ ok: true, blob: async () => new Blob(['fallback']) })
    await render({ src: '/api/fallback', loading: 'lazy' })
    assert.equal(host.querySelector('img').src, 'blob:test')
  } finally {
    await act(async () => root.unmount())
    globalThis.fetch = saved.fetch; globalThis.IntersectionObserver = saved.observer
    URL.createObjectURL = saved.create; URL.revokeObjectURL = saved.revoke
    await server.close(); dom.window.close()
  }
})
