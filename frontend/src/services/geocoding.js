import { request } from './api.js'

const resultCache = new Map()

export function geocodeQuery({ name = '', modern_name = '', region = '' }) {
  return modern_name.trim() || [name.trim(), region.trim()].filter(Boolean).join(', ')
}

export function normalizeGeocodeResults(results) {
  if (!Array.isArray(results)) return []
  return results.flatMap(result => {
    const latitude = Number(result.latitude ?? result.lat)
    const longitude = Number(result.longitude ?? result.lon)
    const label = result.label ?? result.display_name
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90
      || !Number.isFinite(longitude) || longitude < -180 || longitude > 180
      || typeof label !== 'string' || !label) return []
    return [{
      id: String(result.id ?? result.place_id ?? `${latitude},${longitude}`),
      label,
      latitude,
      longitude,
      category: result.category ?? [result.type, result.class].filter(Boolean).join(' · '),
    }]
  })
}

export async function searchPlaceCoordinates(place, { signal } = {}) {
  const query = geocodeQuery(place)
  if (!query) return Promise.reject(new Error('Enter a modern name or a place name before searching.'))
  const cacheKey = query.toLocaleLowerCase()
  if (resultCache.has(cacheKey)) return resultCache.get(cacheKey)
  const matches = normalizeGeocodeResults(await request('/geocoding/places', {
    params: { q: query }, signal,
  }))
  resultCache.set(cacheKey, matches)
  return matches
}
