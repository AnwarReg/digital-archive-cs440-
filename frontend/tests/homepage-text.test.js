import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

// Homepage text editors change in the editor area: shown on the homepage, original wording otherwise.
let server, React, act, createRoot, HomeShowcase, HomepageEditor, homeTextModule, dom
const originalFetch = globalThis.fetch
const response = (body, status = 200) => ({ ok: status < 400, status, json: async () => structuredClone(body) })
const settle = async () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })

before(async () => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
  for (const name of ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'Node', 'Event', 'getComputedStyle']) globalThis[name] = dom.window[name]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  globalThis.IntersectionObserver = class { observe() {} disconnect() {} unobserve() {} }
  React = await import('react'); ({ act } = React); ({ createRoot } = await import('react-dom/client'))
  server = await createServer({ configFile: false, plugins: [react()], server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
  ;({ default: HomeShowcase } = await server.ssrLoadModule('/src/components/HomeShowcase.jsx'))
  ;({ default: HomepageEditor } = await server.ssrLoadModule('/src/components/HomepageEditor.jsx'))
  homeTextModule = await server.ssrLoadModule('/src/services/homeText.js')
})
after(async () => { globalThis.fetch = originalFetch; await server?.close(); dom?.window.close() })

async function render(Component) {
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(React.createElement(Component, {})))
  await settle()
  return { host, done: async () => { await act(async () => root.unmount()); host.remove() } }
}

test('saved text is shown and blank or unchanged pieces keep the original wording', () => {
  const { homeText, changedHomeText } = homeTextModule
  assert.equal(homeText({ hero_title: 'New' }, 'hero_title'), 'New')
  assert.equal(homeText({ hero_title: '   ' }, 'hero_title'), 'History lives in the places\nwe remember.')
  assert.deepEqual(changedHomeText({ hero_title: 'History lives in the places\nwe remember.', places_text: ' Follow us. ', welcome_text: '' }),
    { places_text: 'Follow us.' })
})

test('the homepage shows the text editors saved, with their line breaks', async () => {
  globalThis.fetch = async url => {
    if (url === '/api/site/home') return response({ texts: { hero_title: 'Records of the forts\nand their people', path2_title: 'Find a fort' } })
    if (url.startsWith('/api/locations')) return new Promise(() => {}) // the globe is not part of this test
    return response({ items: [], total: 0, page: 1, page_size: 50 })
  }
  const { host, done } = await render(HomeShowcase)
  try {
    assert.equal(host.querySelector('h1').innerHTML, 'Records of the forts<br>and their people')
    assert.match(host.textContent, /Find a fort/)
    assert.match(host.textContent, /Original records\.New connections\./, 'pieces nobody changed keep the original text')
  } finally { await done() }
})

test('the homepage still shows the original text when the saved text cannot load', async () => {
  globalThis.fetch = async url => {
    if (url === '/api/site/home') return response({}, 503)
    if (url.startsWith('/api/locations')) return new Promise(() => {})
    return response({ items: [], total: 0, page: 1, page_size: 50 })
  }
  const { host, done } = await render(HomeShowcase)
  try { assert.equal(host.querySelector('h1').textContent, 'History lives in the placeswe remember.') }
  finally { await done() }
})

test('editors change pieces, put back the original, and save only what differs', async () => {
  const puts = []
  globalThis.fetch = async (url, options = {}) => {
    if (url === '/api/site/home/config') return response({ texts: { welcome_text: 'Our own welcome' }, updated_by: 'heidi@example.test', updated_at: '2026-11-20T15:00:00Z' })
    if (url === '/api/site/home' && options.method === 'PUT') {
      const texts = JSON.parse(options.body).texts
      puts.push(texts)
      return response({ texts, updated_by: 'heidi@example.test', updated_at: '2026-11-29T10:00:00Z' })
    }
    throw new Error(`Unexpected request: ${url}`)
  }
  const { host, done } = await render(HomepageEditor)
  const field = key => host.querySelector(`#home-${key}`)
  const type = async (element, value) => act(async () => {
    const prototype = element.tagName === 'TEXTAREA' ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const button = text => [...host.querySelectorAll('button')].find(node => node.textContent === text)
  try {
    assert.equal(field('welcome_text').value, 'Our own welcome')
    assert.equal(field('hero_title').value, 'History lives in the places\nwe remember.')
    assert.match(host.textContent, /by heidi@example\.test/)
    assert.equal(button('Save homepage').disabled, true)

    await type(field('hero_title'), 'Records of the forts\nand their people')
    await act(async () => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await settle()
    assert.deepEqual(puts.at(-1), { hero_title: 'Records of the forts\nand their people', welcome_text: 'Our own welcome' })
    assert.match(host.textContent, /The homepage now shows this text/)

    // "Use original" next to the welcome text puts the site's wording back; saving drops it.
    const welcome = field('welcome_text').closest('div')
    await act(async () => [...welcome.querySelectorAll('button')].find(node => node.textContent === 'Use original').click())
    await act(async () => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await settle()
    assert.deepEqual(puts.at(-1), { hero_title: 'Records of the forts\nand their people' })
  } finally { await done() }
})
