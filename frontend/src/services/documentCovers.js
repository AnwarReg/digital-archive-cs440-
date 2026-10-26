const fullImage = url => url.replace(/([?&])variant=thumbnail(?=&|$)/, '$1variant=full')

// Prefer the archival page, followed only by photos of explicitly linked places.
export function documentCoverCandidates(document, places = [], { fullSize = false } = {}) {
  const imageSource = fullSize ? fullImage : url => url
  const candidates = []
  if (document.thumbnail_url) candidates.push({
    src: imageSource(document.thumbnail_url), kind: 'scan', label: 'Archival page',
    alt: `First scanned page of ${document.reference}`,
  })
  for (const name of document.locations || []) {
    const place = places.find(item => item.name === name && item.thumbnail)
    if (place) candidates.push({
      src: imageSource(place.thumbnail), kind: 'place', label: `Place · ${place.name}`,
      alt: `Photograph of ${place.name}, linked to ${document.reference}`,
    })
  }
  return candidates
}
