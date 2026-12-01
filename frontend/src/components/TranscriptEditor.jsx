import { useEffect, useRef, useState } from 'react'
import { useLeaveWarning } from '../hooks/useLeaveWarning'
import { documentsApi } from '../services/documentsApi'
import { ocrExamplesApi } from '../services/ocrExamplesApi'
import ScanViewer from './ScanViewer'
import styles from './TranscriptEditor.module.css'

let nextKey = 0
const row = (text, place = null) => ({ key: ++nextKey, text, bbox: place?.bbox ?? null, outline: place?.outline ?? null })
const joined = rows => rows.map(item => item.text.trim()).filter(Boolean).join('\n')
// A line's box grows to show all of its text, wrapping instead of scrolling sideways.
const fit = element => { if (element) { element.style.height = 'auto'; element.style.height = `${element.scrollHeight}px` } }

// The page's lines with their place on the scan when known. A page read by OCR (or corrected
// since) has `text_lines`; otherwise the saved text is split into lines with no place.
function rowsFor(page) {
  const lines = page.text_lines ?? []
  if (lines.length) return lines.map(line => row(line.text, line))
  const text = page.ocr_text ?? ''
  return text.trim() ? text.split('\n').filter(line => line.trim()).map(line => row(line.trim())) : [row('')]
}

// Text pasted or typed as a whole becomes lines again. A line keeps its place when its text is
// one of the page's lines, or, while the line count is unchanged, when it sits in the same row.
function rowsFromText(text, previous) {
  const lines = text.split('\n')
  const sameCount = lines.length === previous.length
  const unused = [...previous]
  return lines.map((line, index) => {
    const match = unused.findIndex(item => item.bbox && item.text.trim() === line.trim())
    const place = match >= 0 ? unused.splice(match, 1)[0] : sameCount ? previous[index] : null
    return row(line, place)
  })
}

// The selected page's scan beside its transcript, one row per line. Pointing at a row marks
// that line on the scan, so each line can be checked against the handwriting. Saving sends the
// text; the server keeps each line's place on the scan when its text is edited in place.
export default function TranscriptEditor({ documentId, page, imageUrl, pager, disabled, onDirty, onSaved, onBusy }) {
  const [saved, setSaved] = useState(page.ocr_text ?? null)
  // The rows as last saved, so Discard can bring them back with their places on the scan.
  const [savedRows, setSavedRows] = useState(() => rowsFor(page))
  const [rows, setRows] = useState(savedRows)
  const baseline = joined(savedRows)
  const [plain, setPlain] = useState(null)
  const [active, setActive] = useState(null)
  const [zoom, setZoom] = useState(0)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)
  // The page's entry in the OCR example library, if an editor has verified it.
  const [example, setExample] = useState(null)
  const [verifyOnSave, setVerifyOnSave] = useState(false)
  const pending = useRef(false)
  const inputs = useRef(new Map())
  const focusNext = useRef(null)
  const text = plain ?? joined(rows)
  const dirty = (plain == null ? joined(rows) : joined(rowsFromText(plain, rows))) !== baseline
  useLeaveWarning(dirty || busy)
  useEffect(() => { onDirty(dirty) }, [dirty, onDirty])

  useEffect(() => {
    const controller = new AbortController()
    ocrExamplesApi.list({ sourceImageId: page.id, signal: controller.signal })
      .then(list => setExample(Array.isArray(list) ? list[0] ?? null : null))
      .catch(() => { /* Without the library the box just starts unticked. */ })
    return () => controller.abort()
  }, [page.id])

  // Each line's box is as tall as its text. Its height depends on the column's width, which
  // settles after the first layout and changes with the window, so measure again whenever it does.
  const list = useRef(null)
  useEffect(() => {
    const element = list.current
    if (!element || typeof ResizeObserver === 'undefined') return undefined
    let width = 0
    const observer = new ResizeObserver(([entry]) => {
      if (Math.round(entry.contentRect.width) === width) return
      width = Math.round(entry.contentRect.width)
      inputs.current.forEach(fit)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [plain])

  // After Enter or Backspace changes the rows, the cursor goes to the row that should have it.
  useEffect(() => {
    if (!focusNext.current) return
    const { key, at } = focusNext.current
    focusNext.current = null
    const input = inputs.current.get(key)
    if (input) { input.focus(); input.setSelectionRange(at, at) }
  }, [rows])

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
    const body = plain == null ? joined(rows) : joined(rowsFromText(plain, rows))
    return run(async () => {
      const updated = await documentsApi.saveTranscript(documentId, page.id, body, saved)
      const next = rowsFor(updated)
      setSaved(updated.ocr_text); setSavedRows(next); setRows(next); setPlain(null); onSaved(updated)
      // A verified page's example keeps the same text as the page.
      if (verified && (updated.ocr_text ?? '').trim()) { setExample(await ocrExamplesApi.fromPage(documentId, page.id)); setVerifyOnSave(false) }
    }, verified ? 'Transcript saved, and the OCR example now uses this text.' : 'Transcript saved. The reader and search now use this text.')
  }

  function toggleVerified(checked) {
    if (checked && dirty) { setVerifyOnSave(true); setNotice({ text: 'Save the transcript to add this image to the OCR examples.', error: false }); return }
    if (checked) return run(async () => setExample(await ocrExamplesApi.fromPage(documentId, page.id)),
      'Added to the OCR examples. New archives can now choose this image as their example.')
    setVerifyOnSave(false)
    if (!example) return
    if (!window.confirm('Remove this image from the OCR examples? Archives that use it will go back to the shared example images.')) return
    return run(async () => { await ocrExamplesApi.remove(example.id); setExample(null) }, 'Removed from the OCR examples.')
  }

  function edit(index, value) {
    setNotice(null)
    setRows(current => current.map((item, at) => at === index ? { ...item, text: value } : item))
  }
  function insertAfter(index, before = '', after = '') {
    setNotice(null)
    const added = row(after)
    focusNext.current = { key: added.key, at: 0 }
    setRows(current => [...current.slice(0, index), { ...current[index], text: before }, added, ...current.slice(index + 1)])
  }
  function remove(index) {
    setNotice(null)
    setActive(null)
    setRows(current => {
      if (current.length === 1) return [{ ...current[0], text: '', bbox: null, outline: null }]
      const previous = current[index - 1]
      if (previous) focusNext.current = { key: previous.key, at: previous.text.length }
      return current.filter((_, at) => at !== index)
    })
  }
  function keyDown(event, index) {
    const input = event.currentTarget
    if (event.key === 'Enter') {
      // Enter splits the line at the cursor, like a text editor.
      event.preventDefault()
      insertAfter(index, input.value.slice(0, input.selectionStart), input.value.slice(input.selectionEnd))
    } else if (event.key === 'Backspace' && input.selectionStart === 0 && input.selectionEnd === 0 && index > 0) {
      // Backspace at the start joins the line onto the one above.
      event.preventDefault()
      const previous = rows[index - 1]
      focusNext.current = { key: previous.key, at: previous.text.length }
      setRows(current => [...current.slice(0, index - 1), { ...previous, text: previous.text + input.value }, ...current.slice(index + 1)])
    } else if (event.key === 'ArrowUp' && index > 0 && input.selectionStart === 0) {
      event.preventDefault(); inputs.current.get(rows[index - 1].key)?.focus()
    } else if (event.key === 'ArrowDown' && index < rows.length - 1 && input.selectionEnd === input.value.length) {
      event.preventDefault(); inputs.current.get(rows[index + 1].key)?.focus()
    }
  }

  const marked = active == null ? null : rows[active]
  const placed = rows.some(item => item.bbox)
  const canVerify = Boolean((dirty ? text : saved ?? '').trim())
  return <section className={styles.editor} aria-label="Edit image transcript" aria-busy={busy}>
    <div className={styles.scan}>
      <ScanViewer tall src={imageUrl} alt={`Scan of ${page.page_label || `page ${page.position}`}`} pager={pager}
        highlight={marked?.bbox ?? undefined} outline={marked?.outline ?? undefined} focus={zoom} />
    </div>
    <div className={styles.text}>
      <div className={styles.head}>
        <h3>Transcript</h3>
        <div className={styles.modes} role="group" aria-label="Edit the transcript as">
          <button type="button" aria-pressed={plain == null} disabled={busy} onClick={() => { if (plain != null) { setRows(rowsFromText(plain, rows)); setPlain(null) } }}>Lines</button>
          <button type="button" aria-pressed={plain != null} disabled={busy} onClick={() => { if (plain == null) setPlain(rows.map(item => item.text).join('\n')) }}>Plain text</button>
        </div>
      </div>
      <p className={styles.hint}>
        {placed ? 'Point at a line to see it on the scan; ⌖ zooms in. Enter starts a new line, Backspace at the start joins it to the line above.'
          : 'Type or paste the text, one line of the page per line.'}
        {' '}Edited lines keep their place on the scan; lines you add are not marked on it.
      </p>
      {saved === null && <p className={styles.hint}>No OCR text yet. You can enter a transcript for this image.</p>}
      {plain != null
        ? <label className={styles.plain}><span className={styles.srOnly}>Page transcript</span>
          <textarea data-plain value={plain} disabled={busy} rows={18} maxLength={200000} spellCheck={false}
            onChange={event => { setPlain(event.target.value); setNotice(null) }} /></label>
        : <ol ref={list} className={styles.lines} aria-label="Transcript lines" onMouseLeave={() => setActive(null)}>
          {rows.map((item, index) => <li key={item.key} className={[index === active ? styles.active : '', item.bbox ? '' : styles.unplaced].join(' ')}
            onMouseEnter={() => setActive(index)}>
            <span className={styles.number} aria-hidden="true">{index + 1}</span>
            <textarea rows={1} ref={element => { if (element) { inputs.current.set(item.key, element); fit(element) } else inputs.current.delete(item.key) }}
              value={item.text} disabled={busy} spellCheck={false} aria-label={`Line ${index + 1}`}
              onFocus={() => setActive(index)} onChange={event => { fit(event.target); edit(index, event.target.value.replace(/\n/g, ' ')) }} onKeyDown={event => keyDown(event, index)} />
            <span className={styles.rowTools}>
              {item.bbox && <button type="button" aria-label={`Zoom to line ${index + 1} on the scan`} title="Zoom to this line on the scan"
                onClick={() => { setActive(index); setZoom(value => value + 1) }}>⌖</button>}
              <button type="button" aria-label={`Add a line after line ${index + 1}`} title="Add a line below" disabled={busy} onClick={() => insertAfter(index, item.text)}>＋</button>
              <button type="button" aria-label={`Remove line ${index + 1}`} title="Remove this line" disabled={busy} onClick={() => remove(index)}>×</button>
            </span>
          </li>)}
        </ol>}
      <label className={styles.verified}>
        <input type="checkbox" checked={Boolean(example) || verifyOnSave} disabled={busy || disabled || (!example && !canVerify)}
          onChange={event => toggleVerified(event.target.checked)} />
        <span>Verified — use this image as an OCR example <small>its text matches the image line by line; new archives in the same hand can choose it</small></span>
      </label>
      <p className={styles.hint}>Saving updates the reader and search, clears the generated summary, and withdraws the searchable PDF until text recognition runs again.</p>
      {disabled && <p role="status">Wait for OCR to finish before saving. Your draft stays here.</p>}
      <div className={styles.actions}>
        {dirty && <button type="button" disabled={busy} onClick={() => { setRows(savedRows); setPlain(null); setActive(null); setNotice(null) }}>Discard changes</button>}
        <button type="button" className={styles.primary} disabled={busy || disabled || !dirty} onClick={save}>{busy ? 'Saving transcript…' : 'Save transcript'}</button>
      </div>
      {dirty && <p role="status" className={styles.hint}>Unsaved transcript. Save before deleting images or changing their order.</p>}
      {notice && <p role={notice.error ? 'alert' : 'status'} className={notice.error ? styles.error : styles.saved}>{notice.text}</p>}
    </div>
  </section>
}
