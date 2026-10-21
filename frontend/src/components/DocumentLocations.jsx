import { useState } from 'react'
import { useArchive } from '../hooks/useArchive'
import { locationsApi } from '../services/locationsApi'
import styles from './UploadPages.module.css'

export default function DocumentLocations({ selectedIds, onChange }) {
  const request = useArchive('locations')
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const selected = new Set(selectedIds.map(Number))
  async function addLocation(event) {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    setSaving(true); setError('')
    try {
      const location = await locationsApi.create({ name: trimmed })
      onChange([...new Set([...selectedIds.map(Number), location.id])])
      setName('')
      request.retry()
    } catch (failure) { setError(failure.message) } finally { setSaving(false) }
  }
  return <section className={styles.locationSection} aria-label="Document locations">
    <h3>Locations</h3>
    <p className={styles.muted}>Connect this document to one or more places in the archive.</p>
    <form className={styles.addLocation} onSubmit={addLocation}>
      <label htmlFor="new-document-location">Add a location</label>
      <div><input id="new-document-location" value={name} onChange={event => setName(event.target.value)} placeholder="Type a location name" maxLength={255} />
        <button type="submit" disabled={saving || !name.trim()}>{saving ? 'Adding…' : 'Add location'}</button></div>
      {error && <p role="alert">{error}</p>}
    </form>
    {!request.data ? <p role={request.error ? 'alert' : 'status'}>{request.error?.message || 'Loading locations…'} {request.error && <button type="button" onClick={request.retry}>Try again</button>}</p>
      : request.data.length === 0 ? null
        : <div className={styles.locationChoices}>{request.data.map(location => <label key={location.id}>
          <input type="checkbox" checked={selected.has(location.id)} onChange={event => onChange(event.target.checked
            ? [...selectedIds, location.id]
            : selectedIds.filter(id => Number(id) !== location.id))} />
          <span><strong>{location.name}</strong>{location.kind && <small>{location.kind}</small>}</span>
        </label>)}</div>}
  </section>
}
