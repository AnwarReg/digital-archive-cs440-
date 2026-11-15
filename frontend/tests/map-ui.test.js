import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

let dom, server, React, act, createRoot, MapPage, root, host
const originalFetch = globalThis.fetch
const originalResizeObserver = globalThis.ResizeObserver
const coastal = { id: 1, name: 'Coastal fort', kind: 'Fort', region: 'Coast', modern_name: 'Modern coast', latitude: 0, longitude: 0, document_count: 2, thumbnail: null }
const shared = { ...coastal, id: 2, name: 'Coastal town', kind: 'Town', document_count: 0 }
const unlocated = { ...coastal, id: 3, name: 'Unlocated town', latitude: null, longitude: null }
const response = body => ({ ok: true, json: async () => structuredClone(body) })
const settle = async () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
async function render(route = { view: 'map' }) { await act(async () => root.render(React.createElement(MapPage, { route }))); await settle() }
async function click(element) { assert.ok(element); await act(async () => element.click()); await settle() }
const link = href => [...host.querySelectorAll('a')].find(node => node.getAttribute('href') === href)
const button = text => [...host.querySelectorAll('button')].find(node => node.textContent.trim() === text)
async function mount(fetcher, route) {
  globalThis.fetch = fetcher
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  await render(route)
}
async function cleanup() { await act(async () => root.unmount()); host.remove() }

before(async () => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/#view=map' })
  for (const name of ['window', 'document', 'HTMLElement', 'Element', 'Node', 'Event']) globalThis[name] = dom.window[name]
  Object.defineProperty(dom.window.HTMLElement.prototype, 'clientWidth', { get: () => 800 })
  Object.defineProperty(dom.window.HTMLElement.prototype, 'clientHeight', { get: () => 450 })
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react'); ({ act } = React); ({ createRoot } = await import('react-dom/client'))
  server = await createServer({ configFile: false, plugins: [react()], server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
  ;({ default: MapPage } = await server.ssrLoadModule('/src/components/MapPage.jsx'))
})
after(async () => { globalThis.fetch = originalFetch; globalThis.ResizeObserver = originalResizeObserver; await server?.close(); dom?.window.close() })

function fetchPlaces(url) {
  if (url.startsWith('/api/documents?')) return response({ items: [{ id: 7, reference: 'ARCHIVE/7' }], total: 1 })
  if (url === '/api/documents/7') return response({ id: 7, reference: 'ARCHIVE/7' })
  if (url.includes('/api/locations?') && url.includes('has_coordinates=true')) return response([coastal, shared])
  if (/^\/api\/locations(?:\?|$)/.test(url)) return response([coastal, shared, unlocated])
  if (url === '/api/locations/1') return response({ ...coastal, documents: [{ id: 7, reference: 'ARCHIVE/7' }], images: [] })
  throw new Error(`Unexpected request ${url}`)
}

test('map groups overlapping markers, lists unmapped places, and opens real place and writing links', async () => {
  await mount(async url => fetchPlaces(url))
  try {
    assert.ok(!host.textContent.includes('2 places on the map'))
    assert.equal(host.querySelectorAll('.leaflet-marker-icon').length, 1)
    assert.ok(host.querySelector('summary').textContent.includes('Filter by writing'))
    assert.ok(link('#view=location&id=3'))
    await click(host.querySelector('.leaflet-marker-icon'))
    assert.equal(window.location.hash, '#view=map&id=1')
    await render({ view: 'map', id: '1' })
    assert.ok(host.textContent.includes('SELECTED PLACE'))
    assert.ok(button('← All places'))
    assert.ok(link('#view=document&id=7'))
    const search = host.querySelector('#map-place-search')
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(search, 'no matches')
      search.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
    assert.equal(host.querySelectorAll('.leaflet-marker-icon').length, 0)
    assert.ok(host.textContent.includes('No mapped places match your search.'))
    await click(button('Show all places'))
    assert.equal(host.querySelector('#map-place-search').value, '')
    assert.equal(host.querySelectorAll('.leaflet-marker-icon').length, 1)
  } finally { await cleanup() }
})

test('document selection filters map requests and tile errors leave navigation available', async () => {
  const calls = []
  await mount(async url => { calls.push(url); return fetchPlaces(url) })
  try {
    assert.equal(button('ARCHIVE/7'), undefined)
    const search = host.querySelector('#map-document-search')
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(search, 'ARCHIVE')
      search.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
    await act(async () => search.closest('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })))
    await settle()
    await click(button('ARCHIVE/7'))
    assert.equal(window.location.hash, '#view=map&document_id=7')
    await render({ view: 'map', document_id: '7' })
    assert.ok(calls.includes('/api/locations?document_id=7&has_coordinates=true'))
    const tile = host.querySelector('.leaflet-tile')
    assert.ok(tile)
    await act(async () => tile.dispatchEvent(new dom.window.Event('error')))
    assert.ok(host.textContent.includes('The background map could not load.'))
    assert.ok(button('Retry map'))
    assert.ok(link('#view=location&id=3'))
  } finally { await cleanup() }
})
