import { authHeaders, request } from './api.js'
import { describeUploadFailure } from './uploadQueue.js'

const abortError = () => new DOMException('Upload cancelled', 'AbortError')

function detailOf(text) {
  try {
    const { detail } = JSON.parse(text)
    return typeof detail === 'string' ? detail : null
  } catch {
    return null
  }
}

// Authenticated multipart images. XMLHttpRequest reports per-file upload progress.
// `onProgress` receives a fraction between 0 and 1. Rejects with an Error carrying `status` when the
// server answers, and without one when the network fails.
async function uploadImage(path, file, { position, caption, onProgress, signal } = {}, describeFailure = describeUploadFailure) {
  const headers = await authHeaders()
  if (signal?.aborted) throw abortError()
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', path)
    const cancel = () => xhr.abort()
    const finish = (callback, value) => { signal?.removeEventListener('abort', cancel); callback(value) }
    Object.entries(headers).forEach(([name, value]) => xhr.setRequestHeader(name, value))
    xhr.upload.onprogress = event => { if (event.lengthComputable) onProgress?.(event.loaded / event.total) }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try { finish(resolve, JSON.parse(xhr.responseText)) } catch { finish(reject, new Error(describeFailure(xhr.status))) }
      } else {
        finish(reject, Object.assign(new Error(describeFailure(xhr.status, detailOf(xhr.responseText))), { status: xhr.status }))
      }
    }
    xhr.onerror = () => finish(reject, new Error('The archive server is unavailable. Check your connection and try again.'))
    xhr.onabort = () => finish(reject, abortError())
    signal?.addEventListener('abort', cancel, { once: true })
    // No Content-Type header: the browser must add the multipart boundary itself.
    const form = new FormData()
    form.append('file', file)
    form.append('position', String(position))
    if (caption?.trim()) form.append('caption', caption.trim())
    xhr.send(form)
  })
}

export const uploadPage = (documentId, file, options = {}) =>
  uploadImage(`/api/documents/${encodeURIComponent(documentId)}/images`, file, options)

export const uploadLocationPhoto = (locationId, file, options = {}) =>
  uploadImage(`/api/locations/${encodeURIComponent(locationId)}/images`, file, options, (status, detail) => {
    if (status === 404) return 'This place no longer exists.'
    if (status === 409) return 'This photo position is already taken. View the saved place to check its photos.'
    if (status === 413) return detail || 'This photo exceeds the 20 MB upload or image dimension limit.'
    if (status === 415) return 'Only JPEG and PNG photos with a matching file type can be uploaded.'
    return describeUploadFailure(status, detail)
  })

// POST /api/documents/{id}/complete-upload: declare the pages complete and queue one OCR job.
// Repeating it while a job is active returns that job, so a retry is safe.
export const completeUpload = (documentId, options = {}) =>
  request(`/documents/${encodeURIComponent(documentId)}/complete-upload`, { ...options, method: 'POST' })
    .catch(error => {
      if (error.status === 400) error.message = 'Upload at least one page before starting text recognition.'
      throw error
    })

// POST /api/documents/{id}/ocr-example: an optional example of the document's handwriting (an image
// and its exact text) that text recognition sees before each page. It can only be added once.
export async function uploadOcrExample(documentId, { file, text }) {
  const form = new FormData()
  form.append('file', file)
  form.append('text', text)
  let response
  try {
    response = await fetch(`/api/documents/${encodeURIComponent(documentId)}/ocr-example`, { method: 'POST', headers: await authHeaders(), body: form })
  } catch {
    throw new Error('The archive server is unavailable. Check your connection and try again.')
  }
  if (!response.ok) {
    const detail = detailOf(await response.text())
    throw Object.assign(new Error(detail || describeUploadFailure(response.status)), { status: response.status })
  }
  return response.json()
}
