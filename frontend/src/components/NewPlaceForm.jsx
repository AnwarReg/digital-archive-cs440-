import { useId, useState } from 'react'
import { locationsApi } from '../services/locationsApi'
import { buildPlacePayload, findPlaceByName } from '../services/places'
import CoordinateLookup from './CoordinateLookup'
import styles from './PlacesPicker.module.css'

const empty = { name: '', kind: '', region: '', modern_name: '', description: '', latitude: '', longitude: '' }

// A place that is not in the archive yet. Not a <form>: it sits inside the document form, and forms
// cannot be nested, so Enter saves the place here instead of submitting the document.
// `places` is the list already loaded, used to offer the existing place when a name is taken.
export default function NewPlaceForm({ initialName = '', places, onCreated, onUseExisting, onCancel }) {
  const [fields, setFields] = useState({ ...empty, name: initialName })
  const [error, setError] = useState(null)
  const [existing, setExisting] = useState(null)
  const [saving, setSaving] = useState(false)
  const id = useId()
  const field = key => ({ value: fields[key], onChange: event => setFields({ ...fields, [key]: event.target.value }) })

  async function save() {
    if (saving) return
    const { payload, error: invalid } = buildPlacePayload(fields)
    if (invalid) return setError(invalid)
    setError(null)
    setExisting(null)
    setSaving(true)
    try {
      onCreated(await locationsApi.create(payload))
    } catch (failure) {
      if (failure.status === 409) {
        // Names are unique even among removed places, which the list does not include.
        const match = findPlaceByName(places, payload.name)
        setExisting(match)
        setError(match
          ? `“${match.name}” is already in the archive.`
          : `The name “${payload.name}” is taken by a place that was removed. Choose a different name.`)
      } else {
        setError(failure.message)
      }
      setSaving(false)
    }
  }

  function onKeyDown(event) {
    if (event.key === 'Enter' && event.target.tagName !== 'TEXTAREA') { event.preventDefault(); save() }
    else if (event.key === 'Escape') { event.preventDefault(); onCancel() }
  }

  return <div className={styles.newPlace} role="group" aria-labelledby={`${id}-title`} onKeyDown={onKeyDown}>
    <p className={styles.newPlaceTitle} id={`${id}-title`}>New place</p>
    <label>Name <span className={styles.required}>required</span>
      <input type="text" autoFocus autoComplete="off" {...field('name')} />
    </label>
    <div className={styles.pair}>
      <label>Kind<input type="text" placeholder="fort, town, region…" {...field('kind')} /></label>
      <label>Region<input type="text" placeholder="Gold Coast" {...field('region')} /></label>
    </div>
    <label>Modern name<input type="text" placeholder="Cape Coast, Ghana" {...field('modern_name')} /></label>
    <label>Description<textarea rows="2" {...field('description')} /></label>
    <fieldset className={styles.pair}>
      <legend>Coordinates <small>optional: both or neither</small></legend>
      <label>Latitude<input type="text" inputMode="decimal" placeholder="5.10" {...field('latitude')} /></label>
      <label>Longitude<input type="text" inputMode="decimal" placeholder="-1.24" {...field('longitude')} /></label>
      <p className={styles.coordinateHint}>Latitude is north (+) or south (-) of the equator. Longitude is east (+) or west (-) of Greenwich. For example, <strong>5.10, -1.24</strong> is north and west.</p>
    </fieldset>
    <CoordinateLookup place={fields} disabled={saving} onSelect={({ latitude, longitude }) => setFields(current => ({
      ...current, latitude: String(latitude), longitude: String(longitude),
    }))} />
    {error && <p className={styles.error} role="alert">
      {error}
      {existing && <button type="button" onClick={() => onUseExisting(existing)}>Use the existing place</button>}
    </p>}
    <div className={styles.newPlaceActions}>
      <button type="button" className={styles.save} disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save place'}</button>
      <button type="button" onClick={onCancel}>Cancel</button>
    </div>
  </div>
}
