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

function explainPlaceFailure(error) {
  if (error.status === 404) error.message = 'This document or place no longer exists.'
  if (error.status === 422) error.message = 'That place could not be linked.'
  return error
}

export const documentsApi = {
  create: (payload, options = {}) => request('/documents', { ...options, method: 'POST', body: payload }).catch(explainCreateFailure),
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
  // Attach a place to a document. Linking a place that is already linked (409) counts as done.
  linkLocation: (id, locationId, options = {}) =>
    request(documentPath(id, '/locations'), { ...options, method: 'POST', body: { location_id: Number(locationId) } })
      .catch(error => {
        if (error.status === 409) return { document_id: Number(id), location_id: Number(locationId) }
        throw explainPlaceFailure(error)
      }),
  // Detach a place. The API answers 204 even if the place was not linked.
  unlinkLocation: (id, locationId, options = {}) =>
    request(documentPath(id, `/locations/${encodeURIComponent(locationId)}`), { ...options, method: 'DELETE' })
      .catch(error => { throw explainPlaceFailure(error) }),
  delete: (id, options = {}) => request(documentPath(id), { ...options, method: 'DELETE' }),
  images: (id, options = {}) => id == null || id === ''
    ? Promise.reject(noDocument())
    : request(documentPath(id, '/images'), options),
  // Fetch protected PDF bytes with Clerk's token instead of exposing the filesystem key.
  searchablePdf: (id, options = {}) => request(documentPath(id, '/searchable-pdf'), { ...options, blob: true }),
  updateImage: (documentId, imageId, payload, options = {}) => request(documentPath(documentId, `/images/${encodeURIComponent(imageId)}`), { ...options, method: 'PATCH', body: payload }),
  cropImage: (documentId, imageId, box) => request(documentPath(documentId, `/images/${encodeURIComponent(imageId)}/crop`), { method: 'POST', body: box }),
  rotateImage: (documentId, imageId, degrees) => request(documentPath(documentId, `/images/${encodeURIComponent(imageId)}/rotate`), { method: 'POST', body: { degrees } }),
  undoCrop: (documentId, imageId) => request(documentPath(documentId, `/images/${encodeURIComponent(imageId)}/undo-crop`), { method: 'POST' }),
  splitImage: (documentId, imageId, fraction) => request(documentPath(documentId, `/images/${encodeURIComponent(imageId)}/split`), { method: 'POST', body: { fraction } }),
  undoSplit: (documentId, imageId) => request(documentPath(documentId, `/images/${encodeURIComponent(imageId)}/undo-split`), { method: 'POST' }),
  updateOcrRegion: (documentId, imageId, payload, options = {}) => request(documentPath(documentId, `/images/${encodeURIComponent(imageId)}/ocr-region`), { ...options, method: 'PUT', body: payload }),
  saveTranscript: (documentId, imageId, text, expectedText, options = {}) =>
    request(documentPath(documentId, `/images/${encodeURIComponent(imageId)}/transcript`), { ...options, method: 'PUT', body: { ocr_text: text, expected_text: expectedText } })
      .catch(error => {
        if (error.status === 409) error.message = 'OCR may be queued or running, or another editor changed this transcript. Copy your edits before reloading to compare; otherwise retry after OCR finishes.'
        if (error.status === 422) error.message = 'The transcript must be text of at most 200,000 characters.'
        throw error
      }),
  deleteImage: (documentId, imageId, options = {}) => request(documentPath(documentId, `/images/${encodeURIComponent(imageId)}`), { ...options, method: 'DELETE' }),
  // The complete ordered page ID list is saved atomically by the page-order endpoint.
  reorderImages: (documentId, imageIds, options = {}) => request(documentPath(documentId, '/images/order'), { ...options, method: 'PUT', body: { image_ids: imageIds } }),
  // Re-submit a completed document to queue or retry OCR.
  completeUpload: (documentId, options = {}) => request(documentPath(documentId, '/complete-upload'), { ...options, method: 'POST' }),
  // The document's latest OCR job, or null if it has never had one (the API answers 404).
  ocrJob: (id, options = {}) => id == null || id === ''
    ? Promise.resolve(null)
    : request(`/ocr-jobs/${encodeURIComponent(id)}`, options)
      .catch(error => { if (error.status === 404) return null; throw error }),
}
