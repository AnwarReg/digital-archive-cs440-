export const hasCoordinates = place => Number.isFinite(place.latitude) && Number.isFinite(place.longitude)
  && Math.abs(place.latitude) <= 90 && Math.abs(place.longitude) <= 180
export function filterMapPlaces(places, query = '') {
  const term = query.trim().toLocaleLowerCase()
  return places.filter(place => !term || [place.name, place.modern_name, place.region, place.kind]
    .some(value => value?.toLocaleLowerCase().includes(term)))
}
export function groupMapPlaces(places) {
  const groups = new Map()
  for (const place of places.filter(hasCoordinates)) {
    const key = `${place.latitude},${place.longitude}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(place)
  }
  return [...groups.values()]
}
export const mapHref = (id, documentId) => `#${new URLSearchParams({ view: 'map', ...(id ? { id } : {}), ...(documentId ? { document_id: documentId } : {}) })}`
