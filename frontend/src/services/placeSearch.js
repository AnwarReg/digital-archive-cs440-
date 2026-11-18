// Normalize punctuation and accents so place searches work across common spelling variants.
const normalize = value => String(value ?? '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLocaleLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .trim()

export function matchesPlaceSearch(place, query = '') {
  const terms = normalize(query).split(/\s+/).filter(Boolean)
  if (!terms.length) return true
  const searchable = normalize([
    place.name, place.modern_name, place.region, place.kind, place.description,
    place.latitude, place.longitude,
  ].filter(value => value != null).join(' '))
  return terms.every(term => searchable.includes(term))
}
