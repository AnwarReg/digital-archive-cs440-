import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

let server, React, createRoot, act, LocationPage, LocationsList, root, host, dom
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
const button = text => [...host.querySelectorAll('button')].find(node => node.textContent.trim() === text)
async function click(node) { assert.ok(node, 'Expected control exists'); await act(async () => node.click()); await settle() }
// Editing tests mount the editor-area version; the public reader passes no `editable`.
async function mount(fetcher, { id = 7, editable = true, Component = LocationPage } = {}) {
  globalThis.fetch = fetcher
  host = document.createElement('div'); document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(React.createElement(Component, { id, editable })))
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
  ;({ default: LocationPage, LocationsList } = await server.ssrLoadModule('/src/components/LocationPage.jsx'))
})
after(async () => { globalThis.fetch = originalFetch; await server?.close(); dom?.window.close() })

test('detail shows all metadata, ordered captioned photos, document links and a photo upload action', async () => {
  await mount(async () => response(place))
  try {
    for (const value of [place.name, place.kind, place.region, place.modern_name, place.description, '0, -1']) assert.ok(host.textContent.includes(value), value)
    assert.equal(host.querySelector('figure figcaption span').textContent, 'Earlier view')
    assert.equal(host.querySelector('a[aria-label="Read document ARCHIVE/4"]').getAttribute('href'), '/#view=document&id=4')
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

test('delete requires confirmation, supports cancellation, and returns to the places list', async () => {
  let deletes = 0
  await mount(async (_url, options) => {
    if (options.method === 'DELETE') { deletes++; return response(null, 204) }
    return response(place)
  })
  try {
    await click(button('Delete place'))
    assert.ok(host.querySelector('dialog[open]'))
    assert.match(host.querySelector('dialog').textContent, /permanently deletes.*photographs.*linked documents will remain/i)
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

test('leaving the page warns only while the place form has unsaved changes', async () => {
  const leaving = () => {
    const event = new dom.window.Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }
  await mount(async url => url.startsWith('/api/documents') ? response({ items: [], total: 0 }) : response(place))
  try {
    assert.equal(leaving(), false, 'Reading the place')
    await click(button('Edit place'))
    assert.equal(leaving(), false, 'Form opened, nothing changed')
    await type('region', 'Changed region')
    assert.equal(leaving(), true, 'Unsaved field change')
    await type('region', place.region)
    assert.equal(leaving(), false, 'Change undone')
    await click(button('Cancel editing'))
    assert.equal(leaving(), false, 'Form closed')
  } finally { await cleanup() }
})

test('the public place page shows the record without any editing controls', async () => {
  await mount(async () => response(place), { editable: false })
  try {
    assert.equal(host.querySelector('h1').textContent, place.name)
    for (const label of ['Edit place', 'Delete place', 'Add photographs', 'Link documents']) assert.equal(button(label), undefined, label)
    assert.equal(host.querySelector('a[href*="view=edit"]'), null, 'No Edit file link')
    assert.equal(host.querySelector('a[aria-label="Read document ARCHIVE/4"]').getAttribute('href'), '/#view=document&id=4')
  } finally { await cleanup() }
})

test('the edit places list has no create control and the public list stays read-only', async () => {
  for (const editable of [false, true]) {
    await mount(async () => response([]), { editable, Component: LocationsList })
    try {
      assert.equal(Boolean(button('Add a place')), false)
      if (!editable) assert.match(host.textContent, /No places yet/)
      else assert.match(host.querySelector('h1').textContent, /Edit places/)
    } finally { await cleanup() }
  }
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

test('saved location photos delete with confirmation, retain failures, and update cover and empty state', async () => {
  const stored = structuredClone(place)
  let fail = true, deletes = 0
  const originalConfirm = dom.window.confirm
  dom.window.confirm = () => true
  await mount(async (url, options = {}) => {
    if (options.method === 'DELETE') {
      deletes++
      if (fail) return response(null, 503)
      stored.images = stored.images.filter(photo => !url.endsWith(`/${photo.id}`))
      return response(null, 204)
    }
    return response(stored)
  })
  try {
    await click(button('Edit place'))
    assert.match(host.textContent, /Saved photographs · 2/)
    const selected = () => host.querySelector('[aria-label="Saved location photos"] [aria-pressed=true]')
    assert.equal(selected().getAttribute('aria-label'), 'Preview Earlier view')
    dom.window.confirm = () => false
    await click(button('Delete selected photo'))
    assert.equal(deletes, 0)
    dom.window.confirm = () => true
    await click(button('Delete selected photo'))
    assert.match(host.textContent, /Photo was not deleted.*Retry Delete selected photo/)
    assert.equal(selected().getAttribute('aria-label'), 'Preview Earlier view')
    fail = false
    await click(button('Delete selected photo'))
    assert.match(host.textContent, /Saved photographs · 1/)
    assert.equal(selected().getAttribute('aria-label'), 'Preview Later view')
    await click(button('Cancel editing'))
    assert.equal(host.querySelector('figure figcaption span').textContent, 'Later view')
    await click(button('Edit place'))
    await click(button('Delete selected photo'))
    assert.match(host.textContent, /Saved photographs · 0/)
    assert.match(host.textContent, /No saved photos/)
  } finally { dom.window.confirm = originalConfirm; await cleanup() }
})
