import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

// Homepage text editors change in the editor area: shown on the homepage, original wording otherwise.
let server, React, act, createRoot, HomeShowcase, HomepageEditor, homeTextModule, homeContent, dom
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
  homeContent = await server.ssrLoadModule('/src/components/HomeContent.jsx')
})
after(async () => { globalThis.fetch = originalFetch; await server?.close(); dom?.window.close() })

async function render(Component) {
  homeContent.forgetSavedHomeContent()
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
    if (url === '/api/site/home') return response({ texts: { hero_title: 'Records of the forts\nand their people', path2_title: 'Find a fort' }, images: { hero: '/api/site/home/images/hero?v=abc' } })
    if (url.startsWith('/api/locations')) return new Promise(() => {}) // the globe is not part of this test
    return response({ items: [], total: 0, page: 1, page_size: 50 })
  }
  const { host, done } = await render(HomeShowcase)
  try {
    assert.equal(host.querySelector('h1').innerHTML, 'Records of the forts<br>and their people')
    assert.match(host.textContent, /Find a fort/)
    assert.match(host.textContent, /Original records\.New connections\./, 'pieces nobody changed keep the original text')
    assert.match(host.querySelector('header').getAttribute('style'), /--hero-image: url\("\/api\/site\/home\/images\/hero\?v=abc"\)/)
    assert.equal(host.querySelector('[contenteditable]'), null, 'readers never get editable text')
    assert.equal([...host.querySelectorAll('button')].filter(node => /picture/.test(node.textContent)).length, 0, 'or picture buttons')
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

test('editors change text on the page itself, put back the original, and save only what differs', async () => {
  const puts = []
  globalThis.fetch = async (url, options = {}) => {
    if (url === '/api/site/home/config') return response({ texts: { welcome_text: 'Our own welcome' }, images: {}, updated_by: 'heidi@example.test', updated_at: '2026-11-20T15:00:00Z' })
    if (url === '/api/site/home' && options.method === 'PUT') {
      const texts = JSON.parse(options.body).texts
      puts.push(texts)
      return response({ texts, images: {}, updated_by: 'heidi@example.test', updated_at: '2026-11-29T10:00:00Z' })
    }
    if (url.startsWith('/api/locations')) return new Promise(() => {})
    if (url.startsWith('/api/documents')) return response({ items: [], total: 0, page: 1, page_size: 50 })
    throw new Error(`Unexpected request: ${url}`)
  }
  const { host, done } = await render(HomepageEditor)
  const pieces = key => [...host.querySelectorAll(`[data-home-text="${key}"]`)]
  const type = async (element, value) => act(async () => {
    element.dispatchEvent(new Event('focusin', { bubbles: true }))
    element.textContent = value
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const button = text => [...host.querySelectorAll('button')].find(node => node.textContent === text)
  const save = async () => { await act(async () => button('Save homepage').click()); await settle() }
  try {
    assert.equal(pieces('welcome_text')[0].textContent, 'Our own welcome')
    assert.equal(pieces('hero_title')[0].textContent, 'History lives in the places\nwe remember.')
    assert.equal(pieces('hero_title')[0].getAttribute('role'), 'textbox')
    assert.equal(pieces('site_tagline').length, 1, 'the red band at the top is editable too')
    assert.match(host.textContent, /by heidi@example\.test/)
    assert.equal(button('Save homepage').disabled, true)

    // The site name appears in the header and the footer: changing one changes both.
    assert.equal(pieces('site_title').length, 2)
    await type(pieces('site_title')[0], 'The Cape Coast papers')
    assert.equal(pieces('site_title')[1].textContent, 'The Cape Coast papers')

    await type(pieces('hero_title')[0], 'Records of the forts\nand their people')
    await save()
    assert.deepEqual(puts.at(-1), { site_title: 'The Cape Coast papers', hero_title: 'Records of the forts\nand their people', welcome_text: 'Our own welcome' })
    assert.match(host.textContent, /The homepage now looks like this/)

    // "Use original" in the bar acts on the piece last clicked.
    await act(async () => pieces('welcome_text')[0].dispatchEvent(new Event('focusin', { bubbles: true })))
    await act(async () => button('Use original').click())
    assert.match(pieces('welcome_text')[0].textContent, /^This collection brings together/)
    await save()
    assert.deepEqual(puts.at(-1), { site_title: 'The Cape Coast papers', hero_title: 'Records of the forts\nand their people' })

    // A piece over its limit cannot be saved.
    await type(pieces('site_mark')[0], 'ABCDE')
    assert.equal(button('Save homepage').disabled, true)
    assert.match(host.textContent, /Too long: Letters in the circle/)
  } finally { await done() }
})

test('editors replace a picture, see it before saving, and can put the original back', async () => {
  const calls = []
  let images = {}
  globalThis.fetch = async (url, options = {}) => {
    const reply = () => response({ texts: {}, images, updated_by: 'heidi@example.test', updated_at: '2026-11-29T10:00:00Z' })
    if (url === '/api/site/home/config') return reply()
    if (url === '/api/site/home/images/hero' && options.method === 'PUT') {
      calls.push(['upload', options.body.get('file').name]); images = { hero: '/api/site/home/images/hero?v=new' }; return reply()
    }
    if (url === '/api/site/home/images/hero' && options.method === 'DELETE') { calls.push(['remove']); images = {}; return reply() }
    if (url === '/api/site/home' && options.method === 'PUT') { calls.push(['text']); return reply() }
    if (url.startsWith('/api/locations')) return new Promise(() => {})
    if (url.startsWith('/api/documents')) return response({ items: [], total: 0, page: 1, page_size: 50 })
    throw new Error(`Unexpected request: ${url}`)
  }
  const { host, done } = await render(HomepageEditor)
  const hero = () => host.querySelector('[aria-label="Homepage preview"] header[style], [aria-label="Homepage preview"] header')
  const heroStyle = () => [...host.querySelectorAll('header')].map(node => node.getAttribute('style') || '').join(' ')
  const button = text => [...host.querySelectorAll('button')].find(node => node.textContent === text)
  const choose = async (file) => act(async () => {
    const input = button('Change opening picture').parentElement.querySelector('input[type=file]')
    Object.defineProperty(input, 'files', { configurable: true, value: [file] })
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  try {
    assert.ok(hero())
    assert.ok(button('Change footer picture'), 'the footer picture can be changed too')
    assert.equal(button('Use original picture'), undefined, 'nothing to put back yet')

    await choose(new File(['x'], 'notes.pdf', { type: 'application/pdf' }))
    assert.match(host.textContent, /Choose a JPEG or PNG picture/)

    await choose(new File(['jpeg'], 'fort.jpg', { type: 'image/jpeg' }))
    assert.match(heroStyle(), /--hero-image: url\("blob:/, 'the chosen picture shows before saving')
    assert.deepEqual(calls, [], 'nothing is sent until Save')
    await act(async () => button('Save homepage').click()); await settle()
    assert.deepEqual(calls, [['upload', 'fort.jpg'], ['text']])
    assert.match(heroStyle(), /--hero-image: url\("\/api\/site\/home\/images\/hero\?v=new"\)/)

    await act(async () => [...host.querySelectorAll('button')].filter(node => node.textContent === 'Use original picture')[0].click())
    assert.doesNotMatch(heroStyle(), /--hero-image/, 'the site picture shows again')
    await act(async () => button('Save homepage').click()); await settle()
    assert.deepEqual(calls.slice(2), [['remove'], ['text']])
  } finally { await done() }
})
