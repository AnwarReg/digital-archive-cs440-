import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import { documentsApi } from '../services/documentsApi'
import { applyPagePreparation } from '../services/pagePreparation'
import { uploadPage } from '../services/uploadApi'
import { acceptFiles, canPreview, createRunLock, describeActiveJob, extensionOf, hasUnsavedUploads, isActiveJob, moveItem, pageStem, planUploads, runPool, sortByName } from '../services/uploadQueue'
import { useLeaveWarning } from './useLeaveWarning'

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
  const pendingPreparation = useRef(new Map())
  const previews = useRef(new Map())
  const lock = useRef(createRunLock())
  // A run reads the tray as it is at the moment of the click, not as it was when a callback was made.
  const latest = useRef(items)
  useLayoutEffect(() => { latest.current = items }, [items])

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
      return { key, file, url, position: null, status: 'ready', progress: 0, error: null, preparation: { crop: null, split: null, rotation: 0 } }
    }) })
  }

  function remove(key) { release(key); dispatch({ type: 'remove', key }) }
  // The image's turn, crop and split, kept until it is uploaded and applied to the saved page.
  // `preparation` is { rotation, crop, split } from the image editor.
  function prepare(key, preparation) {
    const item = latest.current.find(entry => entry.key === key)
    if (item) dispatch({ type: 'patch', key, patch: { preparation: { rotation: preparation.rotation || 0, crop: preparation.crop ?? null, split: preparation.split ?? null } } })
  }
  function clearPreparation(key) {
    dispatch({ type: 'patch', key, patch: { preparation: { crop: null, split: null, rotation: 0 } } })
  }
  function clear() {
    items.forEach(item => release(item.key))
    dispatch({ type: 'clear' })
    setSkipped([])
    setError(null)
    setCompletion({ state: 'idle' })
    uploadedCount.current = 0
    pendingPreparation.current.clear()
  }

  function resetCompleted() {
    items.forEach(item => release(item.key))
    dispatch({ type: 'clear' })
    setSkipped([])
    setCompletion({ state: 'idle' })
    uploadedCount.current = 0
    pendingPreparation.current.clear()
  }

  // Save the arranged images first; editors start OCR after crop and split review.
  async function send(documentId, queue, signal) {
    let failures = 0
    await runPool(queue, async item => {
      dispatch({ type: 'patch', key: item.key, patch: { status: 'uploading', progress: 0, error: null } })
      try {
        const page = await uploadPage(documentId, item.file, {
          position: item.position, signal,
          onProgress: progress => dispatch({ type: 'patch', key: item.key, patch: { progress } }),
        })
        // Keep choices from successful pages until any failed uploads have been retried.
        if (item.preparation?.crop || item.preparation?.split || item.preparation?.rotation) {
          pendingPreparation.current.set(page.id, { documentId, fileName: item.file.name, preparation: item.preparation })
        }
        uploadedCount.current += 1
        dispatch({ type: 'patch', key: item.key, patch: { status: 'uploaded', progress: 1 } })
      } catch (failure) {
        if (signal.aborted) return
        failures += 1
        dispatch({ type: 'patch', key: item.key, patch: { status: 'failed', progress: 0, error: failure.message } })
      }
    // RAW conversion is memory-heavy, so send a tray containing NEFs one image at a time.
    }, { signal, limit: queue.some(item => extensionOf(item.file.name) === 'nef') ? 1 : undefined })
    if (signal.aborted) return
    if (failures === 0 && uploadedCount.current > 0) {
      // Finish all saved pages after retries so a split cannot change positions mid-batch.
      let adjustmentFailed = false
      for (const [pageId, item] of pendingPreparation.current) {
        if (item.documentId !== documentId) continue
        try {
          await applyPagePreparation(documentId, pageId, item.preparation)
        } catch (failure) {
          adjustmentFailed = true
          setError(new Error(`${item.fileName} uploaded, but its image adjustment failed: ${failure.message}. Review the saved images below before starting text recognition.`))
        }
        pendingPreparation.current.delete(pageId)
      }
      setCompletion({ state: adjustmentFailed ? 'adjustment-failed' : 'saved' })
    }
    onSettled?.()
  }

  // Lock the tray in the same click that starts a run, and create the run's controller before
  // anything is awaited: leaving the page then cancels planning as well as uploads in flight.
  // Returns the run's abort signal, or null if a run is already under way.
  function claim() {
    if (!lock.current.acquire()) return null
    const abort = new AbortController()
    controller.current = abort
    setBusy(true)
    setError(null)
    setSkipped([])
    return abort.signal
  }
  function unlock() {
    lock.current.release()
    setBusy(false)
  }

  // Positions are planned against what the server holds right now, which is also how a resume works.
  // The caller has claimed the lock; release it after all file uploads settle.
  async function plan(documentId, list, signal, keep) {
    try {
      const [stored, job] = await Promise.all([
        documentsApi.images(documentId, { signal }),
        documentsApi.ocrJob(documentId, { signal }),
      ])
      if (signal.aborted) return
      // Checked again here because a job can start after the page was loaded.
      if (isActiveJob(job)) throw new Error(describeActiveJob(job))
      const planned = planUploads(list.map(item => item.file), stored, { keep })
      dispatch({ type: 'merge', items: planned })
      const files = new Map(list.map(item => [item.key, item.file]))
      const preparation = new Map(list.map(item => [item.key, item.preparation]))
      await send(documentId, planned.filter(item => item.status === 'queued').map(item => ({ ...item, file: files.get(item.key), preparation: preparation.get(item.key) })), signal)
    } catch (failure) {
      if (!signal.aborted) setError(failure)
    } finally {
      unlock()
    }
  }

  // `target` is a document id, or an async function that creates the document and resolves to its
  // id, so the tray stays locked while the document is being created too. If creating fails, the
  // lock is released and the error is passed on to the caller (the form shows it).
  async function upload(target) {
    const signal = claim()
    if (!signal) return
    const list = latest.current
    let documentId
    try {
      documentId = typeof target === 'function' ? await target() : target
    } catch (failure) {
      unlock()
      throw failure
    }
    // Left the page while the document was being created: it exists, but nothing is uploaded.
    if (signal.aborted) return unlock()
    await plan(documentId, list, signal)
  }

  // Failed images keep the positions they were given, so a retry does not reshuffle the order.
  async function retryFailed(documentId) {
    const signal = claim()
    if (!signal) return
    const failed = latest.current.filter(item => item.status === 'failed')
    await plan(documentId, failed, signal, new Map(failed.map(item => [item.key, item.position])))
  }

  useLeaveWarning(hasUnsavedUploads(items, busy))
  const counts = items.reduce((tally, item) => ({ ...tally, [item.status]: (tally[item.status] || 0) + 1 }), {})
  return {
    items, skipped, busy, error, completion, counts,
    // The arrangement can change until the first upload starts.
    editable: !busy && items.every(item => item.status === 'ready'),
    add, remove, clear, prepare, clearPreparation,
    move: (key, to) => dispatch({ type: 'move', key, to }),
    sort: () => dispatch({ type: 'sort' }),
    upload, retryFailed,
    resetCompleted,
  }
}
