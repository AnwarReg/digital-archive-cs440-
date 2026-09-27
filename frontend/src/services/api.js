// Shared transport for current and future API services.
export async function request(path, { params = {}, signal } = {}) {
  const query = new URLSearchParams(
    Object.entries(params).filter(([, value]) => value !== '' && value != null),
  )
  let response
  try {
    response = await fetch(`/api${path}${query.size ? `?${query}` : ''}`, { signal })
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
  return response.json()
}
