import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

let server, React, createRoot, act, LocationPage, root, host, dom
const originalFetch = globalThis.fetch
const place = {
  id: 7, name: 'Historical town', modern_name: 'Modern town', kind: 'Town', region: 'Coast',
  description: 'Historical context', latitude: 0, longitude: -1,
  images: [
    { id: 12, position: 5, caption: 'Later view', image_url: '/later.jpg', thumbnail_url: '/later-thumb.jpg' },
    { id: 11, position: 2, caption: 'Earlier view', image_url: '/earlier.jpg', thumbnail_url: '/earlier-thumb.jpg' },
  ], documents: [{ id: 4, reference: 'ARCHIVE/4' }],
}
const response = (body, status = 200) => ({ ok: status < 400, status, json: async () => structuredClone(body) })
const settle = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) }) }
const button = (text, parent = host) => [...parent.querySelectorAll('button')].find(node => node.textContent.trim() === text)
async function click(node) { assert.ok(node, 'Expected control exists'); await act(async () => node.click()); await settle() }
async function mount(fetcher, id = 7) {
  globalThis.fetch = fetcher
  host = document.createElement('div'); document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(React.createElement(LocationPage, { id })))
  await settle()
}
async function cleanup() { await act(async () => root.unmount()); host.remove() }
async function type(name, value) {
  const input = host.querySelector(`[name="${name}"]`)
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
}
async function submit() {
  await act(async () => host.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })))
  await settle()
}

before(async () => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
  for (const name of ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'Node', 'Event']) globalThis[name] = dom.window[name]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  dom.window.HTMLElement.prototype.scrollIntoView = () => {}
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  // Import React DOM after setting up the document so its input events use the DOM path.
  React = await import('react'); ({ act } = React); ({ createRoot } = await import('react-dom/client'))
  server = await createServer({ configFile: false, plugins: [react()], server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
  ;({ default: LocationPage } = await server.ssrLoadModule('/src/components/LocationPage.jsx'))
})
after(async () => { globalThis.fetch = originalFetch; await server?.close(); dom?.window.close() })

test('detail shows all metadata, ordered captioned photos, document links and a photo upload action', async () => {
  await mount(async () => response(place))
  try {
    for (const value of [place.name, place.kind, place.region, place.modern_name, place.description, '0, -1']) assert.ok(host.textContent.includes(value), value)
    assert.equal(host.querySelector('figure figcaption span').textContent, 'Earlier view')
    assert.equal(host.querySelector('a[aria-label="Read document ARCHIVE/4"]').getAttribute('href'), '#view=document&id=4')
    const thumbs = [...host.querySelectorAll('[aria-label^="Show photograph"]')]
    assert.deepEqual(thumbs.map(node => node.getAttribute('aria-label')), ['Show photograph 1: Earlier view', 'Show photograph 2: Later view'])
    await click(thumbs[1])
    assert.equal(host.querySelector('figure figcaption span').textContent, 'Later view')
    await click(button('Add photographs'))
    assert.ok(host.querySelector('input[type=file][multiple]'))
    assert.equal(host.querySelector('[name=name]').value, place.name)
  } finally { await cleanup() }
})

test('edit retains every field after 409 and 422, then immediately displays a successful save', async () => {
  let status = 409
  let stored = structuredClone(place)
  await mount(async (url, options) => {
    if (options.method === 'PATCH') {
      const patch = JSON.parse(options.body)
      assert.equal(patch.name, 'Changed town')
      if (status === 200) stored = { ...stored, ...patch }
      return response(stored, status)
    }
    if (url.startsWith('/api/documents')) return response({ items: [], total: 0 })
    return response(stored)
  })
  try {
    await click(button('Edit place'))
    for (const [name, value] of Object.entries(place)) {
      const input = host.querySelector(`[name="${name}"]`)
      if (input) assert.equal(input.value, String(value))
    }
    await type('name', 'Changed town')
    for (const [code, message] of [[409, /name already exists/], [422, /Check the place details/]]) {
      status = code; await submit()
      assert.match(host.querySelector('[role=alert]').textContent, message)
      assert.equal(host.querySelector('[name=name]').value, 'Changed town')
      assert.equal(host.querySelector('[name=description]').value, place.description)
    }
    status = 200; await submit()
    assert.equal(host.querySelector('h1').textContent, 'Changed town')
    assert.match(host.querySelector('[role=status]').textContent, /saved/)
  } finally { await cleanup() }
})

test('partial-save recovery does not restore a photo deleted before viewing the saved place', async () => {
  let stored = structuredClone(place)
  let failDetailRefresh = false
  const originalConfirm = dom.window.confirm
  dom.window.confirm = () => true
  globalThis.confirm = dom.window.confirm

  await mount(async (url, options = {}) => {
    if (options.method === 'PATCH') {
      const patch = JSON.parse(options.body)
      stored = { ...stored, ...patch }
      failDetailRefresh = true
      return response(stored)
    }
    if (options.method === 'DELETE' && url === '/api/locations/7/images/11') {
      stored.images = stored.images.filter(image => image.id !== 11)
      return response(null, 204)
    }
    if (url.startsWith('/api/documents')) return response({ items: [], total: 0 })
    if (url === '/api/locations/7') {
      if (failDetailRefresh) {
        failDetailRefresh = false
        throw new Error('Connection lost while refreshing place detail')
      }
      return response(stored)
    }
    return response(stored)
  })

  try {
    await click(button('Edit place'))
    await type('name', 'Saved town')
    await submit()

    assert.match(host.querySelector('[role=alert]').textContent, /Place saved.*unavailable/)
    assert.ok(button('View saved place'))
    const deleteButtons = [...host.querySelectorAll('button')].filter(node => node.textContent.trim() === 'Delete photo')
    assert.equal(deleteButtons.length, 2)

    await click(deleteButtons[0])
    assert.ok([...host.querySelectorAll('[role=status]')].some(node => node.textContent.includes('Photo deleted.')))
    assert.equal([...host.querySelectorAll('button')].filter(node => node.textContent.trim() === 'Delete photo').length, 1)

    await click(button('View saved place'))

    assert.equal(host.querySelector('form'), null)
    assert.equal(host.querySelector('h1').textContent, 'Saved town')
    assert.match(host.textContent, /1 photograph\b/)
    assert.equal(host.querySelector('figure figcaption span').textContent, 'Later view')
    assert.ok(!host.textContent.includes('Earlier view'))
    assert.equal(host.querySelectorAll('[aria-label^="Show photograph"]').length, 0)
  } finally {
    dom.window.confirm = originalConfirm
    globalThis.confirm = originalConfirm
    await cleanup()
  }
})

test('delete requires confirmation, supports cancellation, and returns to the places list', async () => {
  let deletes = 0
  await mount(async (_url, options) => {
    if (options.method === 'DELETE') { deletes++; return response(null, 204) }
    return response(place)
  })
  try {
    await click(button('Delete place'))
    assert.ok(host.querySelector('dialog[open]'))
    assert.equal(deletes, 0)
    await click(button('Keep place'))
    assert.equal(host.querySelector('dialog'), null)
    await click(button('Edit place'))
    await type('name', 'Unsaved draft')
    await click(button('Delete place'))
    assert.equal(deletes, 0)
    await click(button('Keep place'))
    assert.equal(host.querySelector('[name="name"]').value, 'Unsaved draft')
    await click(button('Delete place')); await click(button('Confirm delete'))
    assert.equal(deletes, 1)
    assert.equal(window.location.hash, '#view=locations')
  } finally { await cleanup() }
})

test('missing and deleted place responses display not found', async () => {
  await mount(async () => response(null, 404))
  try { assert.match(host.querySelector('h1').textContent, /not found/i) }
  finally { await cleanup() }
})

test('photo tray validates each file, arranges captioned uploads after existing photos and refreshes the gallery', async () => {
  const stored = structuredClone(place)
  const uploads = []
  const oldXHR = globalThis.XMLHttpRequest
  const oldCreate = URL.createObjectURL, oldRevoke = URL.revokeObjectURL
  URL.createObjectURL = () => 'blob:synthetic-photo'
  URL.revokeObjectURL = () => {}
  globalThis.XMLHttpRequest = class {
    upload = {}
    open(method, path) { this.method = method; this.path = path }
    setRequestHeader() {}
    send(form) { this.form = form; uploads.push(this); this.upload.onprogress({ lengthComputable: true, loaded: 1, total: 2 }) }
    complete(status = 201) {
      this.status = status
      const image = { id: 20 + uploads.indexOf(this), position: Number(this.form.get('position')), caption: this.form.get('caption'), image_url: '/new.jpg', thumbnail_url: '/new-thumb.jpg' }
      if (status === 201) stored.images.push(image)
      this.responseText = JSON.stringify(status === 201 ? image : { detail: 'Position taken' })
      this.onload()
    }
  }
  await mount(async url => url.startsWith('/api/documents') ? response({ items: [], total: 0 }) : response(stored))
  try {
    await click(button('Add photographs'))
    const input = host.querySelector('input[type=file]')
    const files = [new File(['a'], 'a.jpg', { type: 'image/jpeg' }), new File(['b'], 'b.png', { type: 'image/png' }),
      { name: 'too-big.jpg', size: 20 * 1024 * 1024 + 1, type: 'image/jpeg' }, { name: 'wrong.gif', size: 10, type: 'image/gif' }]
    Object.defineProperty(input, 'files', { value: files })
    await act(async () => input.dispatchEvent(new dom.window.Event('change', { bubbles: true })))
    assert.match(host.querySelector('[role=alert]').textContent, /too-big.jpg: Each photo must be 20 MB/)
    assert.match(host.querySelector('[role=alert]').textContent, /wrong.gif: Choose a JPEG or PNG/)
    await click(host.querySelector('[aria-label="Move b.png earlier"]'))
    const caption = host.querySelector('[aria-label="Caption for b.png"]')
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(caption, 'New view')
      caption.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
    await submit()
    assert.equal(uploads.length, 2)
    assert.deepEqual(uploads.map(xhr => [xhr.method, xhr.path, xhr.form.get('file').name, xhr.form.get('position')]), [
      ['POST', '/api/locations/7/images', 'b.png', '6'], ['POST', '/api/locations/7/images', 'a.jpg', '7'],
    ])
    assert.equal(uploads[0].form.get('caption'), 'New view')
    assert.equal(host.querySelector('progress[aria-label="Upload progress for b.png"]').value, 50)
    await act(async () => { uploads[0].complete(); uploads[1].complete(409) })
    await settle()
    assert.match(host.textContent, /photo position is already taken/)
    await click(button('Retry unfinished items'))
    assert.equal(uploads.length, 3, 'Only failed photo is retried')
    assert.equal(uploads[2].form.get('position'), '7')
    await act(async () => uploads[2].complete())
    await settle()
    assert.equal(host.querySelector('form'), null)
    assert.equal(host.querySelectorAll('[aria-label^="Show photograph"]').length, 4)
    assert.ok(host.querySelector('[aria-label="Show photograph 3: New view"]'))
  } finally {
    await cleanup()
    globalThis.XMLHttpRequest = oldXHR
    URL.createObjectURL = oldCreate; URL.revokeObjectURL = oldRevoke
  }
})

test('saved photo changes preserve other caption drafts and reorder in one request', async () => {
  const stored = structuredClone(place)
  const calls = []
  let failNextReorder = false
  dom.window.confirm = () => true
  await mount(async (url, options = {}) => {
    calls.push([url, options.method ?? 'GET', options.body])
    if (url === '/api/locations/7' && options.method === 'GET') return response(stored)
    if (url.match(/^\/api\/locations\/7\/images\/\d+$/) && options.method === 'PATCH') {
      const id = Number(url.split('/').at(-1))
      const image = stored.images.find(item => item.id === id)
      image.caption = JSON.parse(options.body).caption
      return response(image)
    }
    if (url === '/api/locations/7/images/order' && options.method === 'PUT') {
      if (failNextReorder) { failNextReorder = false; return response({ detail: 'Could not reorder photos' }, 500) }
      const { image_ids } = JSON.parse(options.body)
      image_ids.forEach((id, position) => { stored.images.find(item => item.id === id).position = position + 1 })
      return response(stored.images)
    }
    if (url.match(/^\/api\/locations\/7\/images\/\d+$/) && options.method === 'DELETE') {
      const id = Number(url.split('/').at(-1))
      stored.images = stored.images.filter(item => item.id !== id)
      return response(null, 204)
    }
    return response(stored)
  })
  try {
    await click(button('Edit place'))
    const captionFor = id => host.querySelector(`input[id$="-photo-caption-${id}"]`)
    const rowFor = id => captionFor(id).closest('li')
    const editCaption = async (id, value) => act(async () => {
      const input = captionFor(id)
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, value)
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })

    await editCaption(11, 'Unsaved earlier draft')
    await editCaption(12, 'Saved later caption')
    await click(button('Save caption', rowFor(12)))
    assert.equal(captionFor(11).value, 'Unsaved earlier draft')
    assert.equal(captionFor(12).value, 'Saved later caption')

    calls.length = 0
    failNextReorder = true
    await click(rowFor(12).querySelector('[aria-label="Move photo 2 up"]'))
    assert.match(host.querySelector('[role="alert"]').textContent, /archive server is unavailable/)
    assert.deepEqual(stored.images.sort((a, b) => a.position - b.position).map(image => image.id), [11, 12])
    assert.equal(captionFor(11).value, 'Unsaved earlier draft')

    calls.length = 0
    await click(rowFor(12).querySelector('[aria-label="Move photo 2 up"]'))
    assert.deepEqual(calls.filter(([, method]) => method === 'PUT').map(([url, , body]) => [url, JSON.parse(body)]), [
      ['/api/locations/7/images/order', { image_ids: [12, 11] }],
    ])
    assert.equal(calls.filter(([, method]) => method === 'PATCH').length, 0)
    assert.equal(captionFor(11).value, 'Unsaved earlier draft')
    assert.equal(captionFor(12).value, 'Saved later caption')

    await click(button('Delete photo', rowFor(12)))
    assert.equal(captionFor(11).value, 'Unsaved earlier draft')
  } finally { await cleanup() }
})
