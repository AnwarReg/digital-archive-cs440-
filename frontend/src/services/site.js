import { authHeaders, request } from './api.js'

const EDITOR_VIEWS = new Set(['upload', 'edit'])

// Editor screens moved from the public site to /admin/ (#87). Old bookmarks and shared
// links such as #view=edit&id=3 are forwarded there, keeping the rest of the hash.
export function editorAreaUrl(hash) {
  const view = new URLSearchParams(hash.replace(/^#/, '')).get('view')
  return EDITOR_VIEWS.has(view) ? `/admin/${hash}` : null
}

// GET /api/site is public and answers whether readers must sign in (#74):
// { "public_read": true | false }. Only an explicit true opens the reader without
// sign-in; a missing endpoint, an error or any other answer keeps the archive private.
export async function loadSite({ signal } = {}) {
  try {
    const response = await fetch('/api/site', { signal })
    if (!response.ok) return { public_read: false }
    const body = await response.json()
    return { public_read: body?.public_read === true }
  } catch (error) {
    if (error.name === 'AbortError') throw error
    return { public_read: false }
  }
}

export async function getSiteConfig({ signal } = {}) {
  return request('/site/config', { signal })
}

export async function updateSite(public_read) {
  return request('/site', { method: 'PATCH', body: { public_read } })
}

// GET /api/site/home is public: what editors changed on the homepage,
// { texts: { key: text }, images: { slot: url } }. Any failure shows the site's own text and
// pictures, so the homepage never depends on this request.
export async function loadHomeContent({ signal } = {}) {
  const nothing = { texts: {}, images: {} }
  try {
    const response = await fetch('/api/site/home', { signal })
    if (!response.ok) return nothing
    const body = await response.json()
    const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {}
    return { texts: object(body?.texts), images: object(body?.images) }
  } catch (error) {
    if (error.name === 'AbortError') throw error
    return nothing
  }
}

export async function getHomeTextConfig({ signal } = {}) {
  return request('/site/home/config', { signal })
}

// Replaces the changed pieces; anything not sent goes back to the original wording.
export async function saveHomeText(texts) {
  return request('/site/home', { method: 'PUT', body: { texts } })
}

// Replaces one homepage picture ('hero' or 'footer') with a JPEG or PNG file.
export async function uploadHomeImage(slot, file) {
  const body = new FormData()
  body.append('file', file)
  let response
  try {
    response = await fetch(`/api/site/home/images/${encodeURIComponent(slot)}`, { method: 'PUT', headers: await authHeaders(), body })
  } catch { throw new Error('The archive server is unavailable. Please try again.') }
  if (!response.ok) {
    const detail = await response.json().then(data => data?.detail).catch(() => null)
    throw new Error(typeof detail === 'string' ? `The picture was not saved: ${detail}.` : 'The picture was not saved. Please try again.')
  }
  return response.json()
}

// Puts the site's own picture back.
export async function removeHomeImage(slot) {
  return request(`/site/home/images/${encodeURIComponent(slot)}`, { method: 'DELETE' })
}
