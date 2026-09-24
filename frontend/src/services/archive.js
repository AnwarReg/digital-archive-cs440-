import { pages } from '../data/archive.js'

export const PAGE_SIZE = 6
export const emptyFilters = { author: '', location: '', subject: '', file: '', from: '', to: '' }
export const filterOptions = Object.fromEntries(['author', 'location', 'subject', 'file'].map(key => [key, [...new Set(pages.map(page => page[key]))]]))

export function searchPages(params) {
  const query = (params.q || '').trim().toLowerCase()
  const matches = pages.filter(page => {
    const searchable = [page.reference, page.file, page.document, page.author, page.subject, page.location, page.description, page.text].join(' ').toLowerCase()
    return (!query || searchable.includes(query)) &&
      ['author', 'location', 'subject', 'file'].every(key => !params[key] || page[key] === params[key]) &&
      (!params.from || page.year_from >= Number(params.from)) && (!params.to || page.year_from <= Number(params.to))
  })
  matches.sort((a, b) => params.sort === 'newest' ? b.year_from - a.year_from : params.sort === 'oldest' ? a.year_from - b.year_from : a.reference.localeCompare(b.reference))
  const total = matches.length
  const page = Math.min(Math.max(1, Number(params.page) || 1), Math.max(1, Math.ceil(total / PAGE_SIZE)))
  return { items: matches.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), total, page, pageCount: Math.ceil(total / PAGE_SIZE) }
}

// Preview and live access are deliberately separate. No fallback to dummy data on API failure.
export const previewArchive = {
  search: searchPages,
  getPage: id => pages.find(page => page.id === id),
  getAdjacentPage: (page, offset) => pages.find(item => item.document === page.document && item.position === page.position + offset),
}
export async function getDocument(id, { signal } = {}) {
  const response = await fetch(`/api/documents/${encodeURIComponent(id)}`, { signal })
  if (!response.ok) throw new Error(response.status === 404 ? 'Document not found.' : 'The archive server is unavailable. Please try again.')
  return response.json()
}
