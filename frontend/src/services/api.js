// Shared transport for current and future API services.
export async function request(path, { params = {}, signal } = {}) {
  const query = new URLSearchParams(
    Object.entries(params).filter(([, value]) => value !== '' && value != null),
  )
  const response = await fetch(`/api${path}${query.size ? `?${query}` : ''}`, { signal })
  if (!response.ok) {
    const error = new Error(response.status === 501
      ? 'This archive feature is not implemented yet.'
      : `Archive request failed (${response.status}).`)
    error.status = response.status
    throw error
  }
  return response.json()
}
