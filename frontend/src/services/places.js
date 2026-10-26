import { documentsApi } from './documentsApi.js'

// Places (locations) as the picker shows them: by name, then id, the order the API uses.
export const sortPlaces = places => [...places].sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id)

// Places whose name, modern name or region contains the query, leaving out ones already chosen.
// An empty query lists every place, so the picker also works as a plain list.
export function filterPlaces(places, query, chosenIds = [], limit = 8) {
  const term = query.trim().toLowerCase()
  const chosen = new Set(chosenIds.map(String))
  return sortPlaces(places)
    .filter(place => !chosen.has(String(place.id)))
    .filter(place => !term || [place.name, place.modern_name, place.region]
      .some(value => value?.toLowerCase().includes(term)))
    .slice(0, limit)
}

// The secondary line under a place's name: "Fort · Gold Coast · today Cape Coast, Ghana".
export const describePlace = place =>
  [place.kind, place.region, place.modern_name && `today ${place.modern_name}`].filter(Boolean).join(' · ')

// Link each place to the document. Never throws: returns which places were linked and which failed,
// so the caller can offer a retry for just the failures.
export async function linkPlaces(documentId, places, options = {}) {
  const results = await Promise.allSettled(places.map(place => documentsApi.linkLocation(documentId, place.id, options)))
  const linked = []
  const failed = []
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') linked.push(places[index])
    else failed.push({ place: places[index], message: result.reason?.message ?? 'Could not link this place.' })
  })
  return { linked, failed }
}

const parseCoordinate = (text, min, max, label) => {
  const value = text.trim()
  if (!value) return { value: null }
  const number = Number(value)
  return Number.isFinite(number) && number >= min && number <= max
    ? { value: number }
    : { error: `${label} must be a number between ${min} and ${max}.` }
}

// Turn the new-place form into the POST /api/locations payload, or explain what to fix. Mirrors the
// API's rules: a trimmed name, and coordinates as a valid pair or not at all.
export function buildPlacePayload({ name = '', kind = '', region = '', modern_name = '', description = '', latitude = '', longitude = '' }) {
  const trimmed = name.trim()
  if (!trimmed) return { error: 'Enter the place name as it appears in the documents.' }
  const lat = parseCoordinate(latitude, -90, 90, 'Latitude')
  const lon = parseCoordinate(longitude, -180, 180, 'Longitude')
  if (lat.error || lon.error) return { error: lat.error || lon.error }
  if ((lat.value == null) !== (lon.value == null)) return { error: 'Give both latitude and longitude, or leave both empty.' }
  const optional = text => text.trim() || null
  return {
    payload: {
      name: trimmed, kind: optional(kind), region: optional(region), modern_name: optional(modern_name),
      description: optional(description), latitude: lat.value, longitude: lon.value,
    },
  }
}

// The place with exactly this name (names are unique and case-sensitive in the API), or null.
export const findPlaceByName = (places, name) => places.find(place => place.name === name.trim()) ?? null
