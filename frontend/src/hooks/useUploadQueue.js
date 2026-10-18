import { useEffect, useReducer, useRef, useState } from 'react'
import { documentsApi } from '../services/documentsApi'
import { completeUpload, uploadPage } from '../services/uploadApi'
import { acceptFiles, canPreview, moveItem, pageStem, planUploads, runPool, sortByName } from '../services/uploadQueue'

function reducer(items, action) {
  switch (action.type) {
    case 'add': return [...items, ...action.items]
    case 'move': return moveItem(items, items.findIndex(item => item.key === action.key), action.to)
    case 'remove': return items.filter(item => item.key !== action.key)
    case 'sort': {
      const byKey = new Map(items.map(item => [item.key, item]))
      return sortByName(items.map(item => item.file)).map(file => byKey.get(pageStem(file.name)))
    }
    case 'clear': return []
    case 'patch': return items.map(item => item.key === action.key ? { ...item, ...action.patch } : item)
    case 'merge': {
      const updates = new Map(action.items.map(item => [item.key, item]))
      return items.map(item => updates.has(item.key) ? { ...item, ...updates.get(item.key) } : item)
    }
    default: return items
  }
}

// The images a person has chosen for one document, their order, and their upload state.
// Items start as "ready" (arranged but not sent); upload() turns the arrangement into positions.
export function useUploadQueue({ onSettled } = {}) {
  const [items, dispatch] = useReducer(reducer, [])
  const [skipped, setSkipped] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [completion, setCompletion] = useState({ state: 'idle' })
  const controller = useRef(null)
  const uploadedCount = useRef(0)
  const previews = useRef(new Map())

  // Leaving the page cancels uploads in flight and releases the preview images.
  useEffect(() => {
    const urls = previews.current
    return () => {
      controller.current?.abort()
      urls.forEach(url => URL.revokeObjectURL(url))
    }
  }, [])

  function release(key) {
    const url = previews.current.get(key)
    if (url) URL.revokeObjectURL(url)
    previews.current.delete(key)
  }

  function add(fileList) {
    const { accepted, skipped: left } = acceptFiles(items.map(item => item.file), [...fileList])
    setSkipped(left)
    dispatch({ type: 'add', items: accepted.map(file => {
      const key = pageStem(file.name)
      const url = canPreview(file.name) ? URL.createObjectURL(file) : null
      if (url) previews.current.set(key, url)
      return { key, file, url, position: null, status: 'ready', progress: 0, error: null }
    }) })
  }

  function remove(key) { release(key); dispatch({ type: 'remove', key }) }
  function clear() {
    items.forEach(item => release(item.key))
    dispatch({ type: 'clear' })
    setSkipped([])
    setError(null)
    setCompletion({ state: 'idle' })
    uploadedCount.current = 0
  }

  async function finish(documentId) {
    setCompletion({ state: 'pending' })
    try { setCompletion({ state: 'done', job: await completeUpload(documentId) }) }
    catch (failure) { setCompletion({ state: 'error', error: failure }) }
  }

  // Send the planned items five at a time, then queue OCR once every image is stored.
  async function send(documentId, queue) {
    const abort = new AbortController()
    controller.current = abort
    setBusy(true)
    let failures = 0
    await runPool(queue, async item => {
      dispatch({ type: 'patch', key: item.key, patch: { status: 'uploading', progress: 0, error: null } })
      try {
        await uploadPage(documentId, item.file, {
          position: item.position, signal: abort.signal,
          onProgress: progress => dispatch({ type: 'patch', key: item.key, patch: { progress } }),
        })
        uploadedCount.current += 1
        dispatch({ type: 'patch', key: item.key, patch: { status: 'uploaded', progress: 1 } })
      } catch (failure) {
        if (abort.signal.aborted) return
        failures += 1
        dispatch({ type: 'patch', key: item.key, patch: { status: 'failed', progress: 0, error: failure.message } })
      }
    }, { signal: abort.signal })
    if (abort.signal.aborted) return
    setBusy(false)
    onSettled?.()
    // OCR is queued only when this session stored new images and nothing is left failing.
    if (failures === 0 && uploadedCount.current > 0) await finish(documentId)
  }

  // Positions are planned against what the server holds right now, which is also how a resume works.
  async function plan(documentId, list) {
    setError(null)
    setSkipped([])
    try {
      const planned = planUploads(list.map(item => item.file), await documentsApi.images(documentId))
      dispatch({ type: 'merge', items: planned })
      const files = new Map(list.map(item => [item.key, item.file]))
      await send(documentId, planned.filter(item => item.status === 'queued').map(item => ({ ...item, file: files.get(item.key) })))
    } catch (failure) {
      setError(failure)
      setBusy(false)
    }
  }

  const counts = items.reduce((tally, item) => ({ ...tally, [item.status]: (tally[item.status] || 0) + 1 }), {})
  return {
    items, skipped, busy, error, completion, counts,
    // The arrangement can change until the first upload starts.
    editable: !busy && items.every(item => item.status === 'ready'),
    add, remove, clear, finish,
    move: (key, to) => dispatch({ type: 'move', key, to }),
    sort: () => dispatch({ type: 'sort' }),
    upload: documentId => plan(documentId, items),
    retryFailed: documentId => plan(documentId, items.filter(item => item.status === 'failed')),
  }
}
