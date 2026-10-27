import { documentCoverCandidates } from './documentCovers.js'

function years(document) {
  if (document.year_from == null) return document.year_to == null ? null : `Until ${document.year_to}`
  return document.year_to == null || document.year_to === document.year_from ? String(document.year_from) : `${document.year_from}–${document.year_to}`
}

// A short introduction to the real collection: interleave a writing with one of
// its linked places, then include remaining places without repeating them.
export function buildHomeChapters(documents = [], places = [], limit = 8) {
  const chapters = []
  const seen = new Set()
  function addPlace(place) {
    const id = `place:${place.id}`
    if (seen.has(id)) return
    seen.add(id)
    chapters.push({
      id, kind: 'place', title: place.name,
      subtitle: place.modern_name ? `Today: ${place.modern_name}` : place.region || 'Place in the archive',
      description: place.description || 'Explore the photographs and writings connected to this place.',
      facts: [['Kind', place.kind], ['Region', place.region]].filter(([, value]) => value),
      href: `#${new URLSearchParams({ view: 'location', id: place.id })}`,
      covers: place.thumbnail ? [{ src: place.thumbnail.replace(/([?&])variant=thumbnail(?=&|$)/, '$1variant=full'), kind: 'place', alt: `Photograph of ${place.name}`, label: 'Place photograph' }] : [],
    })
  }
  for (const document of documents) {
    const id = `document:${document.id}`
    if (seen.has(id)) continue
    seen.add(id)
    chapters.push({
      id, kind: 'document', title: document.reference,
      subtitle: document.authors?.join(', ') || 'An archival writing',
      description: document.summary || 'Open this writing to read its scanned pages and available transcription.',
      facts: [['Dates', years(document)], ['Subjects', document.subjects?.join(' · ')], ['Places', document.locations?.join(' · ')]].filter(([, value]) => value),
      href: `#${new URLSearchParams({ view: 'document', id: document.id })}`,
      covers: documentCoverCandidates(document, places, { fullSize: true }),
    })
    const linked = places.find(place => document.locations?.includes(place.name) && !seen.has(`place:${place.id}`))
    if (linked) addPlace(linked)
  }
  places.forEach(addPlace)
  return chapters.slice(0, limit)
}

export function chapterIndexAtProgress(progress, count) {
  if (count <= 1) return 0
  return Math.round(Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0)) * (count - 1))
}
