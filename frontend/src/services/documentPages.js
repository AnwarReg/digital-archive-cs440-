// Scanned pages of one document, as returned by GET /api/documents/{id}/images.

// Reading order is the page position; id breaks ties so the order never shuffles.
export const orderPages = pages => [...pages].sort((a, b) => a.position - b.position || a.id - b.id)

// Spreads carry a label such as "6-7"; otherwise the position is the page number.
export const pageLabel = page => page.page_label || String(page.position)

// Protected derivative route; ProtectedImage attaches the bearer token when it fetches it.
export const pageImageUrl = (documentId, imageId, variant = 'full', version) =>
  `/api/documents/${encodeURIComponent(documentId)}/images/${encodeURIComponent(imageId)}/file?${new URLSearchParams({ variant, ...(version ? { v: version } : {}) })}`

// "Pages 6–7 of T 70/30" for a spread, "Page 3 of T 70/30" otherwise (SRS Figure 4).
export function pageSubtitle(page, reference) {
  const label = pageLabel(page).replace(/\s*[-–]\s*/, '–')
  return `${label.includes('–') ? 'Pages' : 'Page'} ${label} of ${reference}`
}

// A quoted search opens only a page containing that phrase. Unquoted searches
// prefer the whole text, then every word, then any word. -1 means no page match.
export const exactSearchPhrase = query => /^"([^"]+)"$/.exec(query?.trim() || '')?.[1] || null

// OCR punctuation and line breaks separate words without breaking a quoted phrase.
export function findQuotedPhraseMatch(text, phrase) {
  const words = [...phrase.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].map(match => match[0].toLowerCase())
  if (!words.length) return null
  const tokens = [...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)]
  for (let index = 0; index <= tokens.length - words.length; index++) {
    if (words.every((word, offset) => tokens[index + offset][0].toLowerCase() === word)) {
      const first = tokens[index]
      const last = tokens[index + words.length - 1]
      return { index: first.index, length: last.index + last[0].length - first.index }
    }
  }
  return null
}

export function firstMatchingPage(pages, query) {
  const quoted = exactSearchPhrase(query)
  const phrase = (quoted || query?.trim())?.toLowerCase()
  if (!phrase) return -1
  const words = [...new Set(phrase.split(/\s+/))]
  const texts = pages.map(page => page.ocr_text || '')
  // A quoted phrase must stay together on a page; fallback matches are only
  // useful for ordinary unquoted searches.
  const tests = quoted
    ? [text => findQuotedPhraseMatch(text, quoted) !== null]
    : [text => text.toLowerCase().includes(phrase), text => words.every(word => text.toLowerCase().includes(word)), text => words.some(word => text.toLowerCase().includes(word))]
  for (const test of tests) {
    const index = texts.findIndex(test)
    if (index >= 0) return index
  }
  return -1
}
