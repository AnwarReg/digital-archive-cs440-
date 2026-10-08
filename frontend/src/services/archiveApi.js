import { request } from './api.js'

// Live archive access. No fallback to preview records.
export const archiveApi = {
  // Only the keys the documents endpoint accepts; route state (view, id) must not leak into the query.
  listDocuments: (params = {}, options = {}) => {
    const keys = ['q', 'page', 'page_size']
    return request('/documents', {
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
