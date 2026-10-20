// Turn the new-document form into the POST /api/documents payload, or explain what to fix.

// One entry per line: author names often contain commas ("Smith, John"), so commas are kept.
export const parseLines = text => [...new Set(text.split('\n').map(line => line.trim()).filter(Boolean))]

const parseYear = text => {
  const value = text.trim()
  if (!value) return { year: null }
  return /^\d{1,4}$/.test(value) && Number(value) >= 1 ? { year: Number(value) } : { error: 'Years must be whole numbers between 1 and 9999.' }
}

export function buildDocumentPayload({ reference = '', authors = '', subjects = '', year_from = '', year_to = '' }) {
  const trimmed = reference.trim()
  if (!trimmed) return { error: 'Enter the archive reference, for example T 70/30.' }
  const from = parseYear(year_from)
  const to = parseYear(year_to)
  if (from.error || to.error) return { error: from.error || to.error }
  if (from.year != null && to.year != null && to.year < from.year) return { error: 'The end year must be the same as or later than the start year.' }
  return {
    payload: { reference: trimmed, authors: parseLines(authors), subjects: parseLines(subjects), year_from: from.year, year_to: to.year },
  }
}
