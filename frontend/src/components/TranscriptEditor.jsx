import { useEffect, useRef, useState } from 'react'
import { useLeaveWarning } from '../hooks/useLeaveWarning'
import { documentsApi } from '../services/documentsApi'
import { ocrExamplesApi } from '../services/ocrExamplesApi'
import styles from './EditorGallery.module.css'

export default function TranscriptEditor({ documentId, page, disabled, onDirty, onSaved, onBusy }) {
  const [saved, setSaved] = useState(page.ocr_text ?? null)
  const [text, setText] = useState(saved ?? '')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)
  // The page's entry in the OCR example library, if an editor has verified it.
  const [example, setExample] = useState(null)
  const [verifyOnSave, setVerifyOnSave] = useState(false)
  const pending = useRef(false)
  const dirty = text !== (saved ?? '')
  useLeaveWarning(dirty || busy)

  useEffect(() => {
    const controller = new AbortController()
    ocrExamplesApi.list({ sourceImageId: page.id, signal: controller.signal })
      .then(list => setExample(Array.isArray(list) ? list[0] ?? null : null))
      .catch(() => { /* Without the library the box just starts unticked. */ })
    return () => controller.abort()
  }, [page.id])

  async function run(work, done) {
    if (pending.current) return
    pending.current = true; setBusy(true); onBusy(true); setNotice(null)
    try { await work(); if (done) setNotice({ text: done, error: false }) }
    catch (error) { setNotice({ text: `${error.message} Your edits are retained; retry when ready.`, error: true }) }
    finally { pending.current = false; setBusy(false); onBusy(false) }
  }

  function save() {
    if (disabled) return
    const verified = Boolean(example) || verifyOnSave
    return run(async () => {
      const updated = await documentsApi.saveTranscript(documentId, page.id, text, saved)
      setSaved(updated.ocr_text); setText(updated.ocr_text); onDirty(false); onSaved(updated)
      // A verified page's example keeps the same text as the page.
      if (verified && (updated.ocr_text ?? '').trim()) { setExample(await ocrExamplesApi.fromPage(documentId, page.id)); setVerifyOnSave(false) }
    }, verified ? 'Transcript saved, and the OCR example now uses this text.' : 'Transcript saved. The reader and search now use this text.')
  }

  function toggleVerified(checked) {
    if (checked && dirty) { setVerifyOnSave(true); setNotice({ text: 'Save the transcript to add this page to the OCR examples.', error: false }); return }
    if (checked) return run(async () => setExample(await ocrExamplesApi.fromPage(documentId, page.id)),
      'Added to the OCR examples. New documents can now choose this page as their example.')
    setVerifyOnSave(false)
    if (!example) return
    if (!window.confirm('Remove this page from the OCR examples? Documents that use it will go back to the shared example pages.')) return
    return run(async () => { await ocrExamplesApi.remove(example.id); setExample(null) }, 'Removed from the OCR examples.')
  }

  const canVerify = Boolean((dirty ? text : saved ?? '').trim())
  return <section className={styles.transcript} aria-label="Edit page transcript" aria-busy={busy}>
    <h3>OCR transcript · {page.page_label || `Page ${page.position}`}</h3>
    <p>Correct the selected page’s text and save it for the reader and search. Saving clears the generated summary and withdraws the searchable PDF because its word positions no longer match. Later OCR preserves your corrections; PDF downloads remain unavailable for corrected documents.</p>
    {saved === null && <p>No OCR text yet. You can enter a transcript for this page.</p>}
    <label htmlFor={`transcript-${page.id}`}>Page transcript</label>
    <textarea id={`transcript-${page.id}`} value={text} disabled={busy} rows={12} maxLength={200000} onChange={event => {
      const value = event.target.value; setText(value); setNotice(null); onDirty(value !== (saved ?? ''))
    }} />
    <label className={styles.verified}>
      <input type="checkbox" checked={Boolean(example) || verifyOnSave} disabled={busy || disabled || (!example && !canVerify)}
        onChange={event => toggleVerified(event.target.checked)} />
      <span>Verified — use this page as an OCR example <small>its text matches the page line by line; new documents in the same hand can choose it</small></span>
    </label>
    {disabled && <p role="status">Wait for OCR to finish before saving. Your draft stays here.</p>}
    <button type="button" disabled={busy || disabled || !dirty} onClick={save}>{busy ? 'Saving transcript…' : 'Save transcript'}</button>
    {dirty && <p role="status">Unsaved transcript. Save before deleting pages or changing their order.</p>}
    {notice && <p role={notice.error ? 'alert' : 'status'} className={notice.error ? styles.error : undefined}>{notice.text}</p>}
  </section>
}
