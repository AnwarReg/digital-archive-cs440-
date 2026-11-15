import { useRef, useState } from 'react'
import { useLeaveWarning } from '../hooks/useLeaveWarning'
import { documentsApi } from '../services/documentsApi'
import styles from './EditorGallery.module.css'

export default function TranscriptEditor({ documentId, page, disabled, onDirty, onSaved, onBusy }) {
  const [saved, setSaved] = useState(page.ocr_text ?? null)
  const [text, setText] = useState(saved ?? '')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)
  const pending = useRef(false)
  const dirty = text !== (saved ?? '')
  useLeaveWarning(dirty || busy)
  async function save() {
    if (pending.current || disabled) return
    pending.current = true; setBusy(true); onBusy(true); setNotice(null)
    try {
      const updated = await documentsApi.saveTranscript(documentId, page.id, text, saved)
      setSaved(updated.ocr_text); setText(updated.ocr_text); onDirty(false); onSaved(updated)
      setNotice({ text: 'Transcript saved. The reader and search now use this text.', error: false })
    } catch (error) {
      setNotice({ text: `${error.message} Your edits are retained; retry when ready.`, error: true })
    } finally { pending.current = false; setBusy(false); onBusy(false) }
  }
  return <section className={styles.transcript} aria-label="Edit page transcript" aria-busy={busy}>
    <h3>OCR transcript · {page.page_label || `Page ${page.position}`}</h3>
    <p>Correct the selected page’s text and save it for the reader and search. Saving clears the generated summary and withdraws the searchable PDF because its word positions no longer match. Later OCR preserves your corrections; PDF downloads remain unavailable for corrected documents.</p>
    {saved === null && <p>No OCR text yet. You can enter a transcript for this page.</p>}
    <label htmlFor={`transcript-${page.id}`}>Page transcript</label>
    <textarea id={`transcript-${page.id}`} value={text} disabled={busy} rows={12} maxLength={200000} onChange={event => {
      const value = event.target.value; setText(value); setNotice(null); onDirty(value !== (saved ?? ''))
    }} />
    {disabled && <p role="status">Wait for OCR to finish before saving. Your draft stays here.</p>}
    <button type="button" disabled={busy || disabled || !dirty} onClick={save}>{busy ? 'Saving transcript…' : 'Save transcript'}</button>
    {dirty && <p role="status">Unsaved transcript. Save before deleting pages or changing their order.</p>}
    {notice && <p role={notice.error ? 'alert' : 'status'} className={notice.error ? styles.error : undefined}>{notice.text}</p>}
  </section>
}
