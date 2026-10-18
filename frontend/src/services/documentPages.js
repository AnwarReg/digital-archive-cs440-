// Scanned pages of one document, as returned by GET /api/documents/{id}/images.

// Reading order is the page position; id breaks ties so the order never shuffles.
export const orderPages = pages => [...pages].sort((a, b) => a.position - b.position || a.id - b.id)

// Spreads carry a label such as "6-7"; otherwise the position is the page number.
export const pageLabel = page => page.page_label || String(page.position)

// Protected derivative route; ProtectedImage attaches the bearer token when it fetches it.
export const pageImageUrl = (documentId, imageId, variant = 'full') =>
  `/api/documents/${encodeURIComponent(documentId)}/images/${encodeURIComponent(imageId)}/file?${new URLSearchParams({ variant })}`

// "Pages 6–7 of T 70/30" for a spread, "Page 3 of T 70/30" otherwise (SRS Figure 4).
export function pageSubtitle(page, reference) {
  const label = pageLabel(page).replace(/\s*[-–]\s*/, '–')
  return `${label.includes('–') ? 'Pages' : 'Page'} ${label} of ${reference}`
}

// The first page whose extracted text contains the search: the whole phrase, otherwise every word,
// otherwise any word, matched case-insensitively like the highlighter. -1 if no page matches.
export function firstMatchingPage(pages, query) {
  const phrase = query?.trim().toLowerCase()
  if (!phrase) return -1
  const words = [...new Set(phrase.split(/\s+/))]
  const texts = pages.map(page => (page.ocr_text || '').toLowerCase())
  const tests = [text => text.includes(phrase), text => words.every(word => text.includes(word)), text => words.some(word => text.includes(word))]
  for (const test of tests) {
    const index = texts.findIndex(test)
    if (index >= 0) return index
  }
  return -1
}
