// Keep a token getter, not a token: Clerk refreshes short-lived sessions as needed.
let getSessionToken = async () => null
export function setTokenGetter(getter) { getSessionToken = getter }

// Uploads use XMLHttpRequest for progress events, so they share this token getter.
export async function authHeaders() {
  const token = await getSessionToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

// This transport also handles protected image bytes without putting tokens in URLs.
export async function request(path, { params = {}, signal, blob = false, method = 'GET', body } = {}) {
  const query = new URLSearchParams()
  Object.entries(params).forEach(([key, value]) => {
    if (Array.isArray(value)) value.filter(item => item !== '' && item != null).forEach(item => query.append(key, item))
    else if (value !== '' && value != null) query.append(key, value)
  })
  let response
  const headers = await authHeaders()
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  try {
    response = await fetch(`/api${path}${query.size ? `?${query}` : ''}`, {
      method, signal, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    throw new Error('The archive server is unavailable. Please try again.')
  }
  if (!response.ok) {
    const error = new Error(response.status === 501
      ? 'This archive feature is not available yet.'
      : response.status === 404 ? 'The requested archive or image was not found.'
        : response.status === 422 ? 'Please check your search filters and try again.'
          : response.status === 401 || response.status === 403 ? 'You do not have access to this archive. Please sign in with an approved account.'
            : 'The archive server is unavailable. Please try again.')
    error.status = response.status
    throw error
  }
  if (response.status === 204) return null
  return blob ? response.blob() : response.json()
}
