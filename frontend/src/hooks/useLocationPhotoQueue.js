import { useEffect, useRef, useState } from 'react'
import { locationsApi } from '../services/locationsApi'
import { acceptLocationPhotos, planLocationPhotos, sendLocationPhotos } from '../services/locationPhotos'
import { createRunLock, hasUnsavedUploads, moveItem } from '../services/uploadQueue'
import { useLeaveWarning } from './useLeaveWarning'

export function useLocationPhotoQueue({ locked = false } = {}) {
  const [items, setItems] = useState([])
  const [skipped, setSkipped] = useState([])
  const [busy, setBusy] = useState(false)
  const latest = useRef([])
  const previews = useRef(new Map())
  const controller = useRef(null)
  const lock = useRef(createRunLock())
  useEffect(() => {
    const urls = previews.current
    return () => { controller.current?.abort(); urls.forEach(url => URL.revokeObjectURL(url)) }
  }, [])
  function replace(next) { latest.current = next; setItems(next) }
  function patch(key, changes) { replace(latest.current.map(item => item.key === key ? { ...item, ...changes } : item)) }
  const editable = !locked && !busy && items.every(item => item.status === 'ready')
  function add(files) {
    if (!editable) return
    const { accepted, skipped: rejected } = acceptLocationPhotos(latest.current.map(item => item.file), [...files])
    setSkipped(rejected)
    const added = accepted.map(file => {
      const key = crypto.randomUUID()
      const url = URL.createObjectURL(file)
      previews.current.set(key, url)
      return { key, file, url, caption: '', position: null, status: 'ready', progress: 0, error: null }
    })
    replace([...latest.current, ...added])
  }
  function remove(key) {
    if (!editable) return
    URL.revokeObjectURL(previews.current.get(key))
    previews.current.delete(key)
    replace(latest.current.filter(item => item.key !== key))
  }
  async function upload(locationId, { signal } = {}) {
    if (!lock.current.acquire()) throw new Error('Photo uploads are already running.')
    const abort = new AbortController()
    controller.current = abort
    const cancel = () => abort.abort()
    signal?.addEventListener('abort', cancel, { once: true })
    if (signal?.aborted) abort.abort()
    setBusy(true)
    try {
      if (abort.signal.aborted) throw new DOMException('Upload cancelled', 'AbortError')
      if (!latest.current.length) return { failed: 0 }
      const place = await locationsApi.get(locationId, { signal: abort.signal })
      if (abort.signal.aborted) throw new DOMException('Upload cancelled', 'AbortError')
      const planned = planLocationPhotos(latest.current, place.images)
      replace(planned)
      return await sendLocationPhotos(locationId, planned, { signal: abort.signal, onItem: patch })
    } finally {
      signal?.removeEventListener('abort', cancel)
      lock.current.release()
      if (!abort.signal.aborted) setBusy(false)
    }
  }
  useLeaveWarning(hasUnsavedUploads(items, busy))
  return {
    items, skipped, busy, editable, upload,
    counts: items.reduce((counts, item) => ({ ...counts, [item.status]: (counts[item.status] || 0) + 1 }), {}),
    add, remove,
    clear: () => { if (editable) { [...latest.current].forEach(item => remove(item.key)); setSkipped([]) } },
    move: (key, to) => { if (editable) replace(moveItem(latest.current, latest.current.findIndex(item => item.key === key), to)) },
    sort: () => { if (editable) replace([...latest.current].sort((a, b) => a.file.name.localeCompare(b.file.name, undefined, { numeric: true }))) },
    caption: (key, caption) => { if (editable) patch(key, { caption }) },
  }
}
