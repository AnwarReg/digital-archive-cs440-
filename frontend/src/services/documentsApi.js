import { request } from './api.js'

const documentPath = (id, suffix = '') => `/documents/${encodeURIComponent(id)}${suffix}`
// A detail route without a usable id is a missing document, not a server fault.
const noDocument = () => Object.assign(new Error('No document was selected.'), { status: 404 })

// The shared transport words 409/422 for search; a create form needs its own explanation.
function explainCreateFailure(error) {
  if (error.status === 409) error.message = 'A document with this reference already exists. Choose a different reference.'
  if (error.status === 422) error.message = 'The server could not accept these details. Check the reference and years.'
  throw error
}

export const documentsApi = {
  locations: (_params = {}, options = {}) => request('/locations', options),
  create: (payload, options = {}) => request('/documents', { ...options, method: 'POST', body: payload }).catch(explainCreateFailure),
  linkLocation: (id, locationId, options = {}) => request(documentPath(id, '/locations'), {
    ...options, method: 'POST', body: { location_id: locationId },
  }).catch(error => {
    // A retry after a lost response is complete if the association already exists.
    if (error.status === 409) return { document_id: Number(id), location_id: locationId }
    if (error.status === 404) error.message = 'This document or place no longer exists.'
    if (error.status === 422) error.message = 'The document could not be linked to this place. Please check the selection.'
    throw error
  }),
  filters: (_params = {}, options = {}) => request('/filters', options),
  list: (params = {}, options = {}) => {
    const keys = ['q', 'authors', 'subjects', 'year_from', 'year_to', 'location_id', 'sort', 'page', 'page_size']
    const query = Object.fromEntries(keys
      .filter(key => params[key] != null && params[key] !== '')
      .map(key => [key, ['authors', 'subjects'].includes(key) && !Array.isArray(params[key]) ? [params[key]] : params[key]]))
    return request('/documents', { ...options, params: query })
  },
  get: (id, options = {}) => id == null || id === ''
    ? Promise.reject(noDocument())
    : request(documentPath(id), options),
  update: (id, payload, options = {}) => request(documentPath(id), { ...options, method: 'PATCH', body: payload }),
  unlinkLocation: (id, locationId, options = {}) => request(documentPath(id, `/locations/${encodeURIComponent(locationId)}`), { ...options, method: 'DELETE' }),
  delete: (id, options = {}) => request(documentPath(id), { ...options, method: 'DELETE' }),
  images: (id, options = {}) => id == null || id === ''
    ? Promise.reject(noDocument())
    : request(documentPath(id, '/images'), options),
  updateImage: (documentId, imageId, payload, options = {}) => request(documentPath(documentId, `/images/${encodeURIComponent(imageId)}`), { ...options, method: 'PATCH', body: payload }),
  deleteImage: (documentId, imageId, options = {}) => request(documentPath(documentId, `/images/${encodeURIComponent(imageId)}`), { ...options, method: 'DELETE' }),
  // The document's latest OCR job, or null if it has never had one (the API answers 404).
  ocrJob: (id, options = {}) => request(`/ocr-jobs/${encodeURIComponent(id)}`, options)
    .catch(error => { if (error.status === 404) return null; throw error }),
}
