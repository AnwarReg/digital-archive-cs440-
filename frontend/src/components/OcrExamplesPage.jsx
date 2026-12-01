import { useEffect, useState } from 'react'
import { ocrExamplesApi } from '../services/ocrExamplesApi'
import ProtectedImage from './ProtectedImage'
import styles from './OcrExamplesPage.module.css'

// The editor area's list of handwriting examples for text recognition: each one's image, name and
// exact text, where it came from and how many documents read with it. Names and text can be
// corrected here; removing an example sends its documents back to the shared example pages.
export default function OcrExamplesPage() {
  const [examples, setExamples] = useState(null)
  const [error, setError] = useState(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    ocrExamplesApi.list({ signal: controller.signal })
      .then(list => { setExamples(list); setError(null) })
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message) })
    return () => controller.abort()
  }, [attempt])

  const replace = updated => setExamples(list => list.map(example => example.id === updated.id ? updated : example))
  const drop = id => setExamples(list => list.filter(example => example.id !== id))

  return <div className={styles.page}>
    <p className={styles.eyebrow}>HELP TEXT RECOGNITION</p>
    <h1>OCR examples</h1>
    <p className={styles.lead}>Images of handwriting with their exact text. Before reading an archive, text recognition looks at the example chosen for it, so it learns that writer’s hand. Add an image by ticking “Verified” on its transcript in Edit archives, or upload one when you add an archive.</p>
    {error && <p className={styles.error} role="alert">{error} <button type="button" onClick={() => setAttempt(value => value + 1)}>Retry</button></p>}
    {examples === null && !error && <p role="status">Loading examples…</p>}
    {examples?.length === 0 && <p className={styles.empty}>No examples yet.</p>}
    {examples?.length > 0 && <p className={styles.count}>{examples.length} {examples.length === 1 ? 'example' : 'examples'}</p>}
    <ol className={styles.list}>{(examples || []).map(example => <li key={`${example.id}:${example.updated_at}`}>
      <ExampleCard example={example} onSaved={replace} onRemoved={() => drop(example.id)} />
    </li>)}</ol>
  </div>
}

function ExampleCard({ example, onSaved, onRemoved }) {
  const [name, setName] = useState(example.name)
  const [text, setText] = useState(example.text)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)
  const dirty = name.trim() !== example.name || text !== example.text
  const valid = name.trim() !== '' && text.trim() !== ''

  async function save(event) {
    event.preventDefault()
    setBusy(true); setNotice(null)
    try { onSaved(await ocrExamplesApi.update(example.id, { name: name.trim(), text })) }
    catch (failure) { setNotice({ text: failure.message, error: true }); setBusy(false) }
  }
  async function remove() {
    const used = example.document_count
    if (!window.confirm(`Remove “${example.name}” from the OCR examples?${used ? ` ${used} ${used === 1 ? 'archive uses' : 'archives use'} it and will go back to the shared example pages.` : ''}`)) return
    setBusy(true); setNotice(null)
    try { await ocrExamplesApi.remove(example.id); onRemoved() }
    catch (failure) { setNotice({ text: failure.message, error: true }); setBusy(false) }
  }

  return <form className={styles.card} onSubmit={save} aria-label={`Example ${example.name}`}>
    <div className={styles.image}><ProtectedImage src={ocrExamplesApi.imageUrl(example.id)} alt={`Handwriting example: ${example.name}`} loading="lazy" /></div>
    <div className={styles.fields}>
      <label>Name<input type="text" value={name} maxLength={200} disabled={busy} onChange={event => setName(event.target.value)} /></label>
      <p className={styles.meta}>
        {example.source_document_id
          ? <>From <a href={`#view=edit&id=${example.source_document_id}`}>{example.source_reference || `archive ${example.source_document_id}`}</a></>
          : 'Uploaded'}
        {' · '}{example.document_count ? `Used by ${example.document_count} ${example.document_count === 1 ? 'archive' : 'archives'}` : 'Not used yet'}
      </p>
      <label className={styles.textLabel}>Exact text <small>one line per line of writing</small>
        <textarea value={text} wrap="off" spellCheck={false} disabled={busy} onChange={event => setText(event.target.value)} />
      </label>
      <div className={styles.actions}>
        <button type="submit" className={styles.primary} disabled={busy || !dirty || !valid}>{busy ? 'Saving…' : 'Save changes'}</button>
        {dirty && <button type="button" disabled={busy} onClick={() => { setName(example.name); setText(example.text) }}>Undo changes</button>}
        <span className={styles.spacer} />
        <button type="button" className={styles.danger} disabled={busy} onClick={remove}>Remove</button>
      </div>
      {notice && <p role={notice.error ? 'alert' : 'status'} className={notice.error ? styles.error : undefined}>{notice.text}</p>}
    </div>
  </form>
}
