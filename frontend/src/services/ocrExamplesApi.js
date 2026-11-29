import { request } from './api.js'

// The library of handwriting examples for text recognition (editors only). New uploads go through
// uploadOcrExample in uploadApi.js, which sends the image as a file.
export const ocrExamplesApi = {
  list: ({ sourceImageId, signal } = {}) => request('/ocr-examples', { params: { source_image_id: sourceImageId }, signal }),
  imageUrl: id => `/api/ocr-examples/${encodeURIComponent(id)}/image`,
  // Adds a page whose transcript was verified, or brings its text up to date if it is in already.
  fromPage: (documentId, imageId) => request('/ocr-examples/from-page', { method: 'POST', body: { document_id: Number(documentId), image_id: Number(imageId) } }),
  update: (id, changes) => request(`/ocr-examples/${encodeURIComponent(id)}`, { method: 'PATCH', body: changes }),
  remove: id => request(`/ocr-examples/${encodeURIComponent(id)}`, { method: 'DELETE' }),
}
