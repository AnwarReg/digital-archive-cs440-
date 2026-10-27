import { extensionOf, runPool, sortByName } from './uploadQueue.js'
import { uploadLocationPhoto } from './uploadApi.js'

export const MAX_PHOTO_BYTES = 20 * 1024 * 1024
const identity = file => `${file.name}:${file.size}:${file.lastModified}`

export function acceptLocationPhotos(current, incoming) {
  const seen = new Set(current.map(identity))
  const accepted = []
  const skipped = []
  for (const file of sortByName(incoming)) {
    const extension = extensionOf(file.name)
    const expectedType = extension === 'png' ? 'image/png' : 'image/jpeg'
    let reason
    if (!['jpg', 'jpeg', 'png'].includes(extension) || (file.type && file.type !== expectedType)) reason = 'Choose a JPEG or PNG photo.'
    else if (file.size > MAX_PHOTO_BYTES) reason = 'Each photo must be 20 MB or smaller.'
    else if (file.size === 0) reason = 'This file is empty.'
    else if (seen.has(identity(file))) reason = 'This photo is already selected.'
    if (reason) skipped.push({ name: file.name, reason })
    else { accepted.push(file); seen.add(identity(file)) }
  }
  return { accepted, skipped }
}

// Preserve batch positions on retries, including gaps left by failed uploads.
export function planLocationPhotos(items, existing = []) {
  let next = Math.max(0, ...existing.map(image => image.position), ...items.map(item => item.position || 0)) + 1
  return items.map(item => ({ ...item, position: item.position ?? next++ }))
}

// Upload only unsaved photos. The server's unique position constraint also prevents a
// lost response from creating a second copy when that same position is retried.
export async function sendLocationPhotos(locationId, items, { signal, onItem = () => {}, upload = uploadLocationPhoto } = {}) {
  let failed = 0
  await runPool(items.filter(item => item.status !== 'uploaded'), async item => {
    onItem(item.key, { status: 'uploading', progress: 0, error: null })
    try {
      const image = await upload(locationId, item.file, {
        position: item.position, caption: item.caption, signal,
        onProgress: progress => { if (!signal?.aborted) onItem(item.key, { progress }) },
      })
      if (!signal?.aborted) onItem(item.key, { status: 'uploaded', progress: 1, image })
    } catch (error) {
      if (signal?.aborted) return
      failed += 1
      onItem(item.key, { status: 'failed', progress: 0, error: error.message })
    }
  }, { signal, limit: 4 })
  return { failed }
}
