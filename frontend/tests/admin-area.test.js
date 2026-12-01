import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

let server, React, createRoot, act, App, AdminApp, root, host, dom
const originalFetch = globalThis.fetch
const response = body => ({ ok: true, status: 200, json: async () => structuredClone(body) })
const settle = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) }) }
const navLabels = () => [...host.querySelectorAll('nav:not([aria-label="Footer navigation"]) a')].map(link => link.textContent)
const currentTab = () => host.querySelector('nav a[aria-current=page]')?.textContent
const button = text => [...host.querySelectorAll('button')].find(node => node.textContent.trim() === text)
async function click(node) { assert.ok(node, 'Expected control exists'); await act(async () => node.click()); await settle() }
async function type(name, value) {
  const input = host.querySelector(`[name="${name}"]`)
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
}
// Switches screens the way a tab click does, then lets the hashchange run.
async function go(hash) { window.location.hash = hash; await settle(); await settle() }
// Records each "leave?" question and answers it with `answer`.
function answerLeave(answer) {
  const asked = []
  window.confirm = message => { asked.push(message); return answer }
  return asked
}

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
  window.matchMedia = query => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })
  dom.window.HTMLElement.prototype.scrollIntoView = () => {}
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  globalThis.fetch = async url => response(url.startsWith('/api/locations') ? [] : { items: [], total: 0, page: 1, page_size: 10 })
  React = await import('react'); ({ act } = React); ({ createRoot } = await import('react-dom/client'))
  server = await createServer({ configFile: false, plugins: [react()], server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
  ;({ default: App } = await server.ssrLoadModule('/src/App.jsx'))
  ;({ default: AdminApp } = await server.ssrLoadModule('/src/AdminApp.jsx'))
})
after(async () => { globalThis.fetch = originalFetch; await server?.close(); dom?.window.close() })

test('the public site links to the protected editor page without opening editor screens itself', async () => {
  for (const hash of ['#view=upload', '#view=edit', '#view=edit&id=3']) {
    await mount(App, hash)
    try {
      assert.deepEqual(navLabels(), ['Home', 'Browse archives', 'Places', 'Map', 'Editor area'])
      assert.equal(host.querySelector('h1').textContent, 'Page not found', hash)
      assert.equal(host.querySelector('nav a[href="/admin/"]')?.textContent, 'Editor area')
      assert.equal(host.querySelector('a[href*="view=upload"], a[href*="view=edit"]'), null, 'No editor screens on the reader')
    } finally { await cleanup() }
  }
})

test('the editor area separates add and edit sections for files and places', async () => {
  await mount(AdminApp, '#view=locations')
  try {
    assert.deepEqual(navLabels(), ['Add archives', 'Edit archives', 'Add places', 'Edit places', 'OCR examples', 'Homepage'])
    assert.equal(host.querySelector('nav a[aria-current=page]').textContent, 'Edit places')
    assert.ok(host.querySelector('h1').textContent.includes('Edit places'))
    assert.ok(host.querySelector('header a[href="/"]'), 'Link back to the public archive')
    assert.equal(document.title, 'Edit places · Editor area | A Digital Archive')
    await go('#view=add-location')
    assert.ok(host.querySelector('h1').textContent.includes('Add places'))
    assert.ok(host.querySelector('form[aria-label="Add a place"]'))
  } finally { await cleanup() }
})

test('switching editor screens asks first when there is unsaved work', async () => {
  await mount(AdminApp, '#view=add-location')
  try {
    let asked = answerLeave(true)
    await go('#view=edit')
    assert.equal(asked.length, 0, 'Nothing unsaved, no question')
    assert.equal(currentTab(), 'Edit archives')

    await go('#view=add-location')
    await type('name', 'Unsaved place')
    asked = answerLeave(false)
    await go('#view=edit')
    assert.equal(asked.length, 1, 'Asked before leaving')
    assert.equal(currentTab(), 'Add places', 'Cancel keeps the screen')
    assert.equal(window.location.hash, '#view=add-location', 'Cancel restores the address')
    assert.equal(host.querySelector('[name="name"]').value, 'Unsaved place', 'Cancel keeps the work')

    asked = answerLeave(true)
    await go('#view=edit')
    assert.equal(asked.length, 1)
    assert.equal(currentTab(), 'Edit archives', 'Confirming leaves')
  } finally { await cleanup() }
})

test('the editor header links to the public archive without a visibility toggle', async () => {
  globalThis.fetch = async (url) => {
    if (url === '/api/site') return response({ public_read: false, updated_by: null, updated_at: null })
    return response(url.startsWith('/api/locations') ? [] : { items: [], total: 0, page: 1, page_size: 10 })
  }
  await mount(AdminApp, '#view=upload')
  try {
    await settle()
    assert.ok(host.querySelector('header a[href="/"]'), 'Link back to the public archive')
    assert.equal([...host.querySelectorAll('button')].some(b => /Make public|Make private/.test(b.textContent)), false)
  } finally { await cleanup() }
})

test('the editor header does not update archive visibility', async () => {
  let patchCalled = false
  globalThis.fetch = async (url, opts = {}) => {
    if (url === '/api/site' && opts.method === 'PATCH') { patchCalled = true; return response({ public_read: true, updated_by: 'editor@example.test', updated_at: null }) }
    if (url === '/api/site') return response({ public_read: false, updated_by: null, updated_at: null })
    return response(url.startsWith('/api/locations') ? [] : { items: [], total: 0, page: 1, page_size: 10 })
  }
  await mount(AdminApp, '#view=upload')
  try {
    await settle()
    assert.equal([...host.querySelectorAll('button')].some(b => b.textContent.includes('Make public')), false)
    assert.equal(patchCalled, false, 'No visibility update was sent')
  } finally { await cleanup() }
})

test('moving on after a delete does not ask, even with the form still open', async () => {
  const place = { id: 7, name: 'Historical town', kind: null, region: null, modern_name: null, description: null, latitude: null, longitude: null, images: [], documents: [] }
  globalThis.fetch = async (url, options = {}) => options.method === 'DELETE' ? { ok: true, status: 204, json: async () => null } : response(url.startsWith('/api/locations/7') ? place : [])
  await mount(AdminApp, '#view=location&id=7')
  try {
    const asked = answerLeave(false)
    await click(button('Edit place'))
    await type('name', 'Unsaved name')
    await click(button('Delete place'))
    await click(button('Confirm delete'))
    await settle()
    assert.equal(asked.length, 0)
    assert.equal(window.location.hash, '#view=locations')
    assert.equal(currentTab(), 'Edit places')
  } finally { await cleanup() }
})

test('OCR status polling resumes after a temporary status request failure', async () => {
  const original = globalThis.fetch
  const originalSetInterval = window.setInterval
  const originalClearInterval = window.clearInterval
  const record = { id: 12, reference: 'DOC-12', authors: [], subjects: [], locations: [], summary: 'OCR summary', has_searchable_pdf: true }
  const intervals = []
  let jobRequests = 0
  window.setInterval = (callback, delay) => {
    assert.equal(delay, 3000)
    intervals.push({ callback, active: true })
    return intervals.length - 1
  }
  window.clearInterval = id => { if (intervals[id]) intervals[id].active = false }
  globalThis.fetch = async url => {
    if (url === '/api/documents/12') return response(record)
    if (url === '/api/documents/12/images') return response([])
    if (url === '/api/ocr-jobs/12') {
      jobRequests++
      if (jobRequests === 1) return response({ status: 'pending' })
      if (jobRequests === 2) return { ok: false, status: 503 }
      return response({ status: 'done' })
    }
    assert.fail(`Unexpected request: ${url}`)
  }

  try {
    await mount(App, '#view=document&id=12')
    assert.match(host.textContent, /OCR status: Queued/)
    assert.equal(intervals.filter(timer => timer.active).length, 1)

    await act(async () => { intervals.at(-1).callback(); await new Promise(resolve => setTimeout(resolve, 0)) })
    await settle()
    assert.match(host.textContent, /OCR status: Status unavailable/)
    assert.equal(intervals.filter(timer => timer.active).length, 1, 'Polling stays scheduled after the temporary error')

    await act(async () => { intervals.at(-1).callback(); await new Promise(resolve => setTimeout(resolve, 0)) })
    await settle()
    assert.doesNotMatch(host.textContent, /OCR status: Done/)
    assert.equal(button('↓ Download searchable PDF').disabled, false)
    assert.match(host.textContent, /OCR summary/)
    assert.equal(intervals.filter(timer => timer.active).length, 0, 'Polling stops once the job is done')
  } finally {
    await cleanup()
    globalThis.fetch = original
    window.setInterval = originalSetInterval
    window.clearInterval = originalClearInterval
  }
})

test('reader displays corrected transcript and explains why the PDF is unavailable', async () => {
  const oldResizeObserver = globalThis.ResizeObserver
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  dom.window.HTMLElement.prototype.scrollTo = () => {}
  const oldFetch = globalThis.fetch
  globalThis.fetch = async url => {
    if (url === '/api/documents/7') return response({ id: 7, reference: 'ARCHIVE/7', authors: [], subjects: [], locations: [], summary: null })
    if (url === '/api/documents/7/images') return response([{ id: 12, document_id: 7, filename: 'cover.jpg', position: 1, page_label: 'Cover', ocr_text: 'Corrected voyage\nA second line', ocr_corrected: true, thumbnail_url: '/cover.jpg' }])
    if (url === '/api/ocr-jobs/7') return response({ status: 'done', pages_done: 1, pages_total: 1 })
    return { ok: false, status: 404 }
  }
  try {
    await mount(App, '#view=document&id=7')
    await settle()
    assert.match(host.querySelector('[aria-labelledby="page-text-heading"]').textContent, /Corrected voyage\nA second line/)
    assert.match(host.textContent, /Checked by an archive editor/)
    assert.match(host.textContent, /Searchable PDF unavailable after transcript corrections/)
    assert.equal(button('↓ Download searchable PDF').disabled, true)
    assert.equal(host.querySelector('textarea'), null)
  } finally { await cleanup(); globalThis.fetch = oldFetch; globalThis.ResizeObserver = oldResizeObserver }
})

test('reader does not offer an invalidated PDF after an image edit', async () => {
  const oldFetch = globalThis.fetch
  const oldResizeObserver = globalThis.ResizeObserver
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  dom.window.HTMLElement.prototype.scrollTo = () => {}
  globalThis.fetch = async url => {
    if (url === '/api/documents/7') return response({ id: 7, reference: 'ARCHIVE/7', authors: [], subjects: [], locations: [], has_searchable_pdf: false })
    if (url === '/api/documents/7/images') return response([{ id: 12, filename: 'turned', position: 1, page_label: null, ocr_corrected: false }])
    if (url === '/api/ocr-jobs/7') return response({ status: 'done' })
    return { ok: false, status: 404 }
  }
  try {
    await mount(App, '#view=document&id=7')
    await settle()
    assert.equal(button('↓ Download searchable PDF').disabled, true)
    assert.match(host.textContent, /Text recognition needed after image edits/)
  } finally { await cleanup(); globalThis.fetch = oldFetch; globalThis.ResizeObserver = oldResizeObserver }
})

test('a document shows its keywords, each one a search of the archive', async () => {
  const oldResizeObserver = globalThis.ResizeObserver
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  dom.window.HTMLElement.prototype.scrollTo = () => {}
  const oldFetch = globalThis.fetch
  globalThis.fetch = async url => {
    if (url === '/api/documents/7') return response({ id: 7, reference: 'T 70/30', authors: [], subjects: [], locations: [], summary: 'Letters on building the fort.', keywords: ['Annamaboe', 'lime & bricks'] })
    if (url === '/api/documents/7/images') return response([{ id: 12, document_id: 7, filename: 'page.jpg', position: 1, page_label: null, ocr_text: 'Gentlemen', ocr_corrected: false, thumbnail_url: '/page.jpg' }])
    if (url === '/api/ocr-jobs/7') return response({ status: 'done', pages_done: 1, pages_total: 1 })
    return { ok: false, status: 404 }
  }
  try {
    await mount(App, '#view=document&id=7')
    await settle()
    const links = [...host.querySelectorAll('[aria-labelledby="keywords-heading"] a')]
    assert.deepEqual(links.map(link => link.textContent), ['Annamaboe', 'lime & bricks'])
    assert.equal(links[1].getAttribute('href'), '#view=browse&q=lime+%26+bricks')
  } finally { await cleanup(); globalThis.fetch = oldFetch; globalThis.ResizeObserver = oldResizeObserver }
})
