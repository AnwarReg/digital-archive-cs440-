export const locationFields = ['name', 'kind', 'region', 'modern_name', 'description', 'latitude', 'longitude']

export function locationDraft(location) {
  return Object.fromEntries(locationFields.map(field => [field, String(location[field] ?? '')]))
}

export function buildLocationPayload(draft) {
  const name = draft.name.trim()
  if (!name) return { error: 'Enter a name for this place.' }
  const latitude = draft.latitude.trim()
  const longitude = draft.longitude.trim()
  if (Boolean(latitude) !== Boolean(longitude)) return { error: 'Enter both latitude and longitude, or leave both blank.' }
  const lat = latitude ? Number(latitude) : null
  const lon = longitude ? Number(longitude) : null
  if ((lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) ||
      (lon !== null && (!Number.isFinite(lon) || lon < -180 || lon > 180))) {
    return { error: 'Latitude must be between −90 and 90; longitude must be between −180 and 180.' }
  }
  const values = { name, latitude: lat, longitude: lon }
  for (const field of ['kind', 'region', 'modern_name', 'description']) values[field] = draft[field].trim() || null
  return { payload: values }
}

export function buildLocationPatch(original, draft) {
  const result = buildLocationPayload(draft)
  if (result.error) return result
  const values = result.payload
  const payload = Object.fromEntries(locationFields.filter(field => values[field] !== original[field]).map(field => [field, values[field]]))
  if ('latitude' in payload || 'longitude' in payload) {
    payload.latitude = values.latitude
    payload.longitude = values.longitude
  }
  return { payload }
}
