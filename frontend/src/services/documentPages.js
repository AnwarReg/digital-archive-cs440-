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
