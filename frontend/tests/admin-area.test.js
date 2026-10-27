import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

let server, React, createRoot, act, App, AdminApp, root, host, dom
const originalFetch = globalThis.fetch
const response = body => ({ ok: true, status: 200, json: async () => structuredClone(body) })
const settle = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) }) }
const navLabels = () => [...host.querySelectorAll('nav a')].map(link => link.textContent)

async function mount(Component, hash) {
  window.location.hash = hash
  host = document.createElement('div'); document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(React.createElement(Component)))
  await settle()
}
async function cleanup() { await act(async () => root.unmount()); host.remove() }

before(async () => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
  for (const name of ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'Node', 'Event', 'getComputedStyle']) globalThis[name] = dom.window[name]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  window.scrollTo = () => {}
  globalThis.fetch = async url => response(url.startsWith('/api/locations') ? [] : { items: [], total: 0, page: 1, page_size: 10 })
  React = await import('react'); ({ act } = React); ({ createRoot } = await import('react-dom/client'))
  server = await createServer({ configFile: false, plugins: [react()], server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
  ;({ default: App } = await server.ssrLoadModule('/src/App.jsx'))
  ;({ default: AdminApp } = await server.ssrLoadModule('/src/AdminApp.jsx'))
})
after(async () => { globalThis.fetch = originalFetch; await server?.close(); dom?.window.close() })

test('the public site has no editor tabs, and old editor links do not open editor screens', async () => {
  for (const hash of ['#view=upload', '#view=edit', '#view=edit&id=3']) {
    await mount(App, hash)
    try {
      assert.deepEqual(navLabels(), ['Home', 'Browse archive', 'Places', 'Map'])
      assert.equal(host.querySelector('h1').textContent, 'Page not found', hash)
      assert.equal(host.querySelector('a[href*="view=upload"], a[href*="view=edit"], a[href^="/admin"]'), null, 'No editor links')
    } finally { await cleanup() }
  }
})

test('the editor area holds adding documents, editing files and editing places', async () => {
  await mount(AdminApp, '#view=locations')
  try {
    assert.deepEqual(navLabels(), ['Add documents', 'Edit files', 'Places'])
    assert.equal(host.querySelector('nav a[aria-current=page]').textContent, 'Places')
    assert.ok([...host.querySelectorAll('button')].some(node => node.textContent.trim() === '＋ Add place'))
    assert.ok(host.querySelector('header a[href="/"]'), 'Link back to the public archive')
    assert.equal(document.title, 'Places · Editor area | A Digital Archive')
  } finally { await cleanup() }
})
