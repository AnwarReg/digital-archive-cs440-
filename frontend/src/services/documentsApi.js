import { request } from './api.js'

export const documentsApi = {
  filters: (_params = {}, options = {}) => request('/filters', options),
  list: (params = {}, options = {}) => request('/documents', { ...options, params }),
  search: (params = {}, options = {}) => {
    const keys = ['q', 'authors', 'subjects', 'year_from', 'year_to', 'location_id', 'sort', 'page', 'page_size']
    const query = Object.fromEntries(keys
      .filter(key => params[key] != null && params[key] !== '')
      .map(key => [key, ['authors', 'subjects'].includes(key) && !Array.isArray(params[key]) ? [params[key]] : params[key]]))
    return request(query.q ? '/documents/search' : '/documents', { ...options, params: query })
  },
}
