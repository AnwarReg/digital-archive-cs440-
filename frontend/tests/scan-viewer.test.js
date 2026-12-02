import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

let server, React, createRoot, act, ScanViewer, CONTROLS_IDLE_MS, dom

before(async () => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
  for (const name of ['window', 'document', 'HTMLElement', 'Node', 'Event', 'getComputedStyle']) globalThis[name] = dom.window[name]
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} }
  globalThis.IntersectionObserver ??= class { observe() {} disconnect() {} }
  window.matchMedia = query => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })
  dom.window.HTMLElement.prototype.scrollTo = () => {}
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react'); ({ act } = React); ({ createRoot } = await import('react-dom/client'))
  server = await createServer({ configFile: false, plugins: [react()], server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
  ;({ default: ScanViewer, CONTROLS_IDLE_MS } = await server.ssrLoadModule('/src/components/ScanViewer.jsx'))
})
after(async () => { await server?.close(); dom?.window.close() })

const pointer = (node, type, relatedTarget = null) => act(async () => {
  node.dispatchEvent(new dom.window.MouseEvent(type, { bubbles: true, relatedTarget }))
})

test('the zoom bar and pager step aside when the pointer rests or leaves, and return when it moves', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  const pager = { index: 0, total: 3, onPrevious() {}, onNext() {} }
  await act(async () => root.render(React.createElement(ScanViewer, { src: 'https://example.test/page.jpg', alt: 'Page', pager })))
  const viewer = host.querySelector('[aria-label="Image viewer"]')
  const toolbar = host.querySelector('[role="toolbar"]')
  assert.equal(viewer.dataset.controls, 'shown', 'a new image shows its controls')

  await act(async () => t.mock.timers.tick(CONTROLS_IDLE_MS))
  assert.equal(viewer.dataset.controls, 'hidden', 'they fade once the pointer has rested')

  await pointer(viewer, 'pointermove')
  assert.equal(viewer.dataset.controls, 'shown', 'moving over the scan brings them back')

  await pointer(viewer, 'pointerout', document.body)
  assert.equal(viewer.dataset.controls, 'hidden', 'leaving the scan hides them at once')

  // Resting on a control keeps the bar up, however long the pause.
  await pointer(toolbar, 'pointerover', document.body)
  await act(async () => t.mock.timers.tick(CONTROLS_IDLE_MS * 3))
  assert.equal(viewer.dataset.controls, 'shown')

  await act(async () => root.unmount()); host.remove()
})
