import { useState } from 'react'
import { buildDocumentPayload } from '../services/documentForm'
import styles from './UploadPages.module.css'
import DocumentLocations from './DocumentLocations'

const empty = { reference: '', authors: '', subjects: '', year_from: '', year_to: '' }

// The document's metadata. `onSubmit` receives the validated payload and does the saving; if it
// rejects, its message is shown here and the fields stay as typed.
export default function NewDocumentForm({ onSubmit, submitLabel }) {
  const [fields, setFields] = useState(empty)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [locationIds, setLocationIds] = useState([])
  const field = key => ({ value: fields[key], onChange: event => setFields({ ...fields, [key]: event.target.value }) })

  async function submit(event) {
    event.preventDefault()
    const { payload, error: invalid } = buildDocumentPayload(fields)
    if (invalid) return setError(invalid)
    setError(null)
    setSaving(true)
    try {
      await onSubmit({ ...payload, location_ids: locationIds })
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
    <DocumentLocations selectedIds={locationIds} onChange={setLocationIds} />
    {error && <p className={styles.formError} role="alert">{error}</p>}
    <button className={styles.primary} disabled={saving}>{saving ? 'Creating…' : submitLabel}</button>
  </form>
}
