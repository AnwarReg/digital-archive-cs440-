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

// POST /api/documents/{id}/images. XMLHttpRequest, not fetch, because only XHR reports upload progress.
// `onProgress` receives a fraction between 0 and 1. Rejects with an Error carrying `status` when the
// server answers, and without one when the network fails.
export async function uploadPage(documentId, file, { position, onProgress, signal } = {}) {
  const headers = await authHeaders()
  if (signal?.aborted) throw abortError()
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `/api/documents/${encodeURIComponent(documentId)}/images`)
    Object.entries(headers).forEach(([name, value]) => xhr.setRequestHeader(name, value))
    xhr.upload.onprogress = event => { if (event.lengthComputable) onProgress?.(event.loaded / event.total) }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try { resolve(JSON.parse(xhr.responseText)) } catch { reject(new Error(describeUploadFailure(xhr.status))) }
      } else {
        reject(Object.assign(new Error(describeUploadFailure(xhr.status, detailOf(xhr.responseText))), { status: xhr.status }))
      }
    }
    xhr.onerror = () => reject(new Error('The archive server is unavailable. Check your connection and try again.'))
    xhr.onabort = () => reject(abortError())
    signal?.addEventListener('abort', () => xhr.abort(), { once: true })
    // No Content-Type header: the browser must add the multipart boundary itself.
    const form = new FormData()
    form.append('file', file)
    form.append('position', String(position))
    xhr.send(form)
  })
}

// POST /api/documents/{id}/complete-upload: declare the pages complete and queue one OCR job.
// Repeating it while a job is active returns that job, so a retry is safe.
export const completeUpload = (documentId, options = {}) =>
  request(`/documents/${encodeURIComponent(documentId)}/complete-upload`, { ...options, method: 'POST' })
    .catch(error => {
      if (error.status === 400) error.message = 'Upload at least one page before starting text recognition.'
      throw error
    })
