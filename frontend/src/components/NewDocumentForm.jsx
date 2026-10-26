import { useState } from 'react'
import { buildDocumentPayload } from '../services/documentForm'
import PlacesPicker from './PlacesPicker'
import styles from './UploadPages.module.css'

const empty = { reference: '', authors: '', subjects: '', year_from: '', year_to: '' }

// The document's metadata. `onSubmit` receives the validated payload and does the saving; if it
// rejects, its message is shown here and the fields stay as typed.
// `places` are the chosen locations; the parent links them once the document exists.
export default function NewDocumentForm({ onSubmit, submitLabel, places = [], onAddPlace, onRemovePlace }) {
  const [fields, setFields] = useState(empty)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const field = key => ({ value: fields[key], onChange: event => setFields({ ...fields, [key]: event.target.value }) })

  async function submit(event) {
    event.preventDefault()
    const { payload, error: invalid } = buildDocumentPayload(fields)
    if (invalid) return setError(invalid)
    setError(null)
    setSaving(true)
    try {
      await onSubmit(payload)
    } catch (failure) {
      setError(failure.message)
      setSaving(false)
    }
  }

  return <form className={styles.form} onSubmit={submit} noValidate>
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
    {error && <p className={styles.formError} role="alert">{error}</p>}
    <button className={styles.primary} disabled={saving}>{saving ? 'Creating…' : submitLabel}</button>
  </form>
}
