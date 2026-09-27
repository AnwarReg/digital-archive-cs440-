import { request } from './api.js'

// Live archive access. No fallback to preview records.
export const archiveApi = {
  listDocuments: (params = {}, options = {}) => request('/documents', { ...options, params }),
  search: (params = {}, options = {}) => {
    const keys = ['q', 'file', 'author', 'location', 'subject', 'from', 'to', 'sort', 'page', 'page_size']
    return request('/search', {
      ...options,
      params: Object.fromEntries(keys.filter(key => params[key] != null).map(key => [key, params[key]])),
    })
  },
  getFilters: (options = {}) => request('/filters', options),
  getPage: (id, options = {}) => id == null || id === ''
    ? Promise.reject(new Error('No archive page was selected.'))
    : request(`/pages/${encodeURIComponent(id)}`, options),
  imageUrl: (id, variant = 'full') => `/api/pages/${encodeURIComponent(id)}/image?${new URLSearchParams({ variant })}`,
}
