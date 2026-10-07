// Keep a token getter, not a token: Clerk refreshes short-lived sessions as needed.
let getSessionToken = async () => null
export function setTokenGetter(getter) { getSessionToken = getter }

// This transport also handles protected image bytes without putting tokens in URLs.
export async function request(path, { params = {}, signal, blob = false } = {}) {
  const query = new URLSearchParams()
  Object.entries(params).forEach(([key, value]) => {
    if (Array.isArray(value)) value.filter(item => item !== '' && item != null).forEach(item => query.append(key, item))
    else if (value !== '' && value != null) query.append(key, value)
  })
  let response
  const token = await getSessionToken()
  try {
    response = await fetch(`/api${path}${query.size ? `?${query}` : ''}`, {
      signal, headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    throw new Error('The archive server is unavailable. Please try again.')
  }
  if (!response.ok) {
    const error = new Error(response.status === 501
      ? 'This archive feature is not available yet.'
      : response.status === 404 ? 'The requested archive item was not found.'
        : response.status === 422 ? 'Please check your search filters and try again.'
          : response.status === 401 || response.status === 403 ? 'You do not have access to this archive. Please sign in with an approved account.'
            : 'The archive server is unavailable. Please try again.')
    error.status = response.status
    throw error
  }
  return blob ? response.blob() : response.json()
}
