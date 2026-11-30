import { useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { buildDocumentPayload } from '../services/documentForm'
import PlacesPicker from './PlacesPicker'
import styles from './UploadPages.module.css'

const empty = { reference: '', authors: '', subjects: '', year_from: '', year_to: '' }

// The document's metadata. `onSubmit` receives the validated payload and does the saving; if it
// rejects, its message is shown here and the fields stay as typed.
// `places` are the chosen locations; the parent links them once the document exists.
// `ocrHelp` ({ notes, file, text }) comes from the OCR help shown beside the form; it is checked
// here and `onSubmit(payload, { example })` receives the example ({ file, text } or null).
// With `footer` (a DOM node below that help), the error and submit button are shown there instead.
export default function NewDocumentForm({ onSubmit, submitLabel, places = [], onAddPlace, onRemovePlace, ocrHelp = { notes: '', mode: 'library', exampleId: null, file: null, text: '' }, footer = null }) {
  const formId = useId()
  const [fields, setFields] = useState(empty)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const field = key => ({ value: fields[key], onChange: event => setFields({ ...fields, [key]: event.target.value }) })

  async function submit(event) {
    event.preventDefault()
    const { payload, error: invalid } = buildDocumentPayload(fields)
    if (invalid) return setError(invalid)
    const exampleText = (ocrHelp.text || '').trim()
    const fromLibrary = ocrHelp.mode === 'library' && ocrHelp.exampleId != null
    // A new example is an image and its exact text together, or nothing.
    if (!fromLibrary && Boolean(ocrHelp.file) !== Boolean(exampleText)) return setError('Add both the example image and its exact text, or leave both empty.')
    if (ocrHelp.notes.trim()) payload.ocr_notes = ocrHelp.notes.trim()
    if (fromLibrary) payload.ocr_example_id = ocrHelp.exampleId
    setError(null)
    setSaving(true)
    try {
      await onSubmit(payload, { example: !fromLibrary && ocrHelp.file ? { file: ocrHelp.file, text: exampleText } : null })
    } catch (failure) {
      setError(failure.message)
      setSaving(false)
    }
  }

  const end = <>
    {error && <p className={styles.formError} role="alert">{error}</p>}
    <button className={styles.primary} form={formId} disabled={saving}>{saving ? 'Creating…' : submitLabel}</button>
  </>

  return <><form id={formId} className={styles.form} onSubmit={submit} noValidate>
    <label className={styles.field}><span>Archive reference <span className={styles.required}>required</span></span>
      <input type="text" {...field('reference')} placeholder="T 70/30" autoComplete="off" required />
    </label>
    <div className={styles.columns}>
      <label className={styles.field}><span>Authors <small>one per line</small></span>
        <textarea rows="3" {...field('authors')} />
      </label>
      <label className={styles.field}><span>Subjects <small>one per line</small></span>
        <textarea rows="3" {...field('subjects')} />
      </label>
    </div>
    <fieldset className={styles.years}><legend>Year range <small>optional</small></legend>
      <label>From<input type="number" min="1" max="9999" inputMode="numeric" {...field('year_from')} /></label>
      <label>To<input type="number" min="1" max="9999" inputMode="numeric" {...field('year_to')} /></label>
    </fieldset>
    <PlacesPicker chosen={places} onAdd={onAddPlace} onRemove={onRemovePlace} disabled={saving}
      hint="Places are linked when the document is created." />
    {!footer && end}
  </form>
  {footer && createPortal(end, footer)}
  </>
}
