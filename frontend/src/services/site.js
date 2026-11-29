import { request } from './api.js'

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

// GET /api/site/home is public: the homepage pieces an editor changed ({ texts: { key: text } }).
// Any failure shows the original text, so the homepage never depends on this request.
export async function loadHomeText({ signal } = {}) {
  try {
    const response = await fetch('/api/site/home', { signal })
    if (!response.ok) return {}
    const body = await response.json()
    return body?.texts && typeof body.texts === 'object' ? body.texts : {}
  } catch (error) {
    if (error.name === 'AbortError') throw error
    return {}
  }
}

export async function getHomeTextConfig({ signal } = {}) {
  return request('/site/home/config', { signal })
}

// Replaces the changed pieces; anything not sent goes back to the original wording.
export async function saveHomeText(texts) {
  return request('/site/home', { method: 'PUT', body: { texts } })
}
