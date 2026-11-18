import { useState } from 'react'
import { documentsApi } from '../services/documentsApi'
import { sortPlaces } from '../services/places'
import PlacesPicker from './PlacesPicker'
import styles from './UploadPages.module.css'

// An existing document's places, used on the add-images page and in Edit files. Adding or removing
// a place saves straight away, one place at a time, so a failure never leaves the others half done.
export default function DocumentPlaces({ documentId, initial, hideLabel = false, editorMode = false }) {
  const [linked, setLinked] = useState(() => sortPlaces(initial))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  async function change(place, adding) {
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      if (adding) {
        await documentsApi.linkLocation(documentId, place.id)
        setLinked(current => sortPlaces([...current, place]))
      } else {
        await documentsApi.unlinkLocation(documentId, place.id)
        setLinked(current => current.filter(chosen => chosen.id !== place.id))
      }
    } catch (failure) {
      setError(`${place.name}: ${failure.message}`)
    } finally {
      setSaving(false)
    }
  }

  return <section className={styles.places} aria-label="Places">
    <PlacesPicker chosen={linked} onAdd={place => change(place, true)} onRemove={place => change(place, false)} hideLabel={hideLabel} editorMode={editorMode}
      hint="Changes are saved straight away." />
    <p className={styles.saveState} role="status" aria-live="polite">{saving ? 'Saving…' : ''}</p>
    {error && <p className={styles.formError} role="alert">{error}</p>}
  </section>
}
