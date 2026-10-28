// Planning and scheduling for multi-image uploads. Pure functions, so they run under node --test.

// API contract: upload 4–6 images in parallel, not one at a time and not all at once.
export const UPLOAD_CONCURRENCY = 5
// The backend converts NEF originals into browser-friendly JPEGs after upload.
export const ACCEPTED_EXTENSIONS = ['jpg', 'jpeg', 'png', 'nef']
export const ACCEPT_ATTRIBUTE = ACCEPTED_EXTENSIONS.map(extension => `.${extension}`).join(',')
const PREVIEWABLE = ['jpg', 'jpeg', 'png']

const dot = name => name.lastIndexOf('.')
export const extensionOf = name => dot(name) > 0 ? name.slice(dot(name) + 1).toLowerCase() : ''
export const canPreview = name => PREVIEWABLE.includes(extensionOf(name))
// The server keeps each image's file name without its extension, unique within the document.
export const pageStem = name => dot(name) > 0 ? name.slice(0, dot(name)) : name

// Numeric collation puts DSC_099 before DSC_0100, which is the order the pages were shot in.
export const compareFiles = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
export const sortByName = files => [...files].sort(compareFiles)

// Decide which newly chosen files may join the tray. New files arrive in name order; a file is
// left out if its type is not accepted or its name (without extension) is already in the tray.
export function acceptFiles(current, incoming) {
  const names = new Set(current.map(file => pageStem(file.name)))
  const accepted = []
  const skipped = []
  for (const file of sortByName(incoming)) {
    const stem = pageStem(file.name)
    if (!ACCEPTED_EXTENSIONS.includes(extensionOf(file.name))) {
      skipped.push({ name: file.name, reason: 'Only JPEG, PNG, and NEF files can be uploaded.' })
    } else if (names.has(stem)) {
      skipped.push({ name: file.name, reason: 'An image with the same name (apart from its extension) is already in the list.' })
    } else {
      names.add(stem)
      accepted.push(file)
    }
  }
  return { accepted, skipped }
}

// Move the entry at `from` so it sits at index `to`, the way a dragged tile drops into place.
export function moveItem(list, from, to) {
  if (from === to || from < 0 || from >= list.length) return list
  const next = [...list]
  const [moved] = next.splice(from, 1)
  next.splice(Math.max(0, Math.min(to, next.length)), 0, moved)
  return next
}

// Give each file, in the order the uploader arranged them, its position on the document.
// - A file whose name already exists on the document is not sent again ("existing").
// - New files go after the last page that is not part of this selection, in order: a new document
//   gets 1…N as arranged, and new images are added after a document's pages. Gaps left by deleted
//   pages stay gaps.
// - Resuming an interrupted upload by choosing the same files again: the files of that batch that
//   did arrive belong to this selection, so they do not move the start; the missing files drop into
//   the batch's own gaps, where the first run put them.
// - `keep` maps a file key to the position planned for it earlier in this session (a retry); it is
//   reused while it is still free.
export function planUploads(files, existing = [], { keep } = {}) {
  const stored = new Map(existing.map(page => [page.filename, page]))
  const selected = new Set(files.map(file => pageStem(file.name)))
  const taken = new Set(existing.map(page => page.position))
  const reserved = new Map()
  for (const file of files) {
    const key = pageStem(file.name)
    const position = keep?.get(key)
    if (stored.has(key) || position == null || taken.has(position)) continue
    reserved.set(key, position)
    taken.add(position)
  }
  let next = Math.max(0, ...existing.filter(page => !selected.has(page.filename)).map(page => page.position)) + 1
  return files.map(file => {
    const key = pageStem(file.name)
    const page = stored.get(key)
    if (page) return { key, position: page.position, status: 'existing', progress: 1, error: null }
    let position = reserved.get(key)
    if (position == null) {
      while (taken.has(next)) next += 1
      position = next
      taken.add(position)
    }
    return { key, position, status: 'queued', progress: 0, error: null }
  })
}

// While a document's OCR job is pending or processing, new images would not be part of it: the
// worker checks the page count it was given, and complete-upload returns the active job.
export const isActiveJob = job => Boolean(job && ['pending', 'processing'].includes(job.status))
export function describeActiveJob(job) {
  const progress = job.status === 'processing' && job.pages_total ? ` (${job.pages_done} of ${job.pages_total} pages done)` : ''
  return `Text recognition is ${job.status === 'processing' ? 'running' : 'queued'} for this document${progress}. Add images after it finishes, so they are included.`
}

// Run `worker` over `items` with at most `limit` in flight. Workers handle their own errors;
// an abort stops new items from starting.
export async function runPool(items, worker, { limit = UPLOAD_CONCURRENCY, signal } = {}) {
  let next = 0
  async function lane() {
    while (next < items.length && !signal?.aborted) await worker(items[next++])
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane))
}

// What a person should read when an image fails to upload.
export function describeUploadFailure(status, detail) {
  if (status === 401 || status === 403) return 'You do not have access to upload images. Sign in again with an approved account.'
  if (status === 404) return 'This document no longer exists.'
  if (status === 409) return detail || 'An image with this position or file name already exists.'
  if (status === 413) return 'This file is larger than the server accepts.'
  if (status === 415) return 'This file type is not supported. Use JPEG, PNG or NEF.'
  if (status === 422) return 'The server could not accept this file.'
  return 'The server could not process this file. Check that it is a valid image and try again.'
}

// One upload run at a time. Taken synchronously in the click that starts a run, before anything is
// awaited, so a second click or an edit to the tray cannot slip in while the run is being planned.
export function createRunLock() {
  let held = false
  return {
    acquire: () => (held ? false : (held = true)),
    release: () => { held = false },
    get held() { return held },
  }
}

// Chosen images that are not saved yet would be lost if the page were closed or left.
export function hasUnsavedUploads(items, busy = false) {
  return busy || items.some(item => item.status !== 'uploaded' && item.status !== 'existing')
}
