import { useEffect, useId, useState } from 'react'
import { locationsApi } from '../services/locationsApi'
import { describePlace, filterPlaces } from '../services/places'
import NewPlaceForm from './NewPlaceForm'
import styles from './PlacesPicker.module.css'

// Choose places (locations) for a document: search the archive's places, pick one with the mouse
// or with ↑ ↓ and Enter, and remove a chosen place with the × on its chip. A place that is not in the
// archive yet can be created here ("+ New place") and is chosen straight away. Controlled: `chosen`
// is a list of { id, name }, and the parent decides what adding or removing means.
// `hideLabel` keeps the label for screen readers only, for pages that already head the section "Places".
export default function PlacesPicker({ chosen, onAdd, onRemove, disabled = false, hint, hideLabel = false, editorMode = false }) {
  const [places, setPlaces] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  // null when closed; otherwise the name to start the new place with.
  const [creating, setCreating] = useState(null)
  const id = useId()

  useEffect(() => {
    const controller = new AbortController()
    locationsApi.list({ signal: controller.signal })
      .then(list => { setPlaces(list); setLoadError(null) })
      .catch(error => { if (!controller.signal.aborted) setLoadError(error) })
    return () => controller.abort()
  }, [attempt])

  const matches = places ? filterPlaces(places, query, chosen.map(place => place.id)) : []
  const typed = query.trim()
  // Offer to create what was typed unless a place with that name already exists.
  const offerCreate = typed !== '' && !places?.some(place => place.name.toLowerCase() === typed.toLowerCase())
  const optionCount = matches.length + (offerCreate ? 1 : 0)
  const current = Math.min(active, optionCount - 1)
  const showList = open && !disabled && creating === null && places !== null && optionCount > 0
  const listId = `${id}-list`
  const optionId = index => `${id}-option-${index}`

  function pick(place) {
    onAdd(place)
    setQuery('')
    setActive(0)
  }

  function startCreating(name = typed) {
    setCreating(name)
    setOpen(false)
  }

  function created(place) {
    setPlaces(list => [...list, place])
    setCreating(null)
    pick(place)
  }

  function choose(index) {
    if (index < matches.length) pick(matches[index])
    else if (offerCreate) startCreating()
  }

  function onKeyDown(event) {
    if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); setActive(Math.min(current + 1, optionCount - 1)) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(Math.max(current - 1, 0)) }
    // Enter picks the highlighted place and never submits the surrounding form.
    else if (event.key === 'Enter') { event.preventDefault(); if (showList && current >= 0) choose(current) }
    else if (event.key === 'Escape') setOpen(false)
  }

  return <div className={`${styles.picker} ${editorMode ? styles.editorPicker : ''}`}>
    {editorMode && <div className={styles.linkedHeading}>
      <strong>Linked places ({chosen.length})</strong>
      <span>Remove a link here, or search below to add a place.</span>
    </div>}
    {!chosen.length && editorMode && <p className={styles.emptyLinked}>No places linked yet.</p>}
    <label className={hideLabel && !editorMode ? styles.srOnly : styles.label} htmlFor={`${id}-input`}>
      {editorMode ? 'Add a place' : <>Places <small>optional</small></>}
    </label>
    {chosen.length > 0 && <ul className={editorMode ? `${styles.chips} ${styles.editChips}` : styles.chips} aria-label="Chosen places">
      {chosen.map(place => <li key={place.id}>
        <span>{place.name}</span>
        <button type="button" aria-label={editorMode ? `Remove ${place.name} from this archive` : `Remove ${place.name}`} disabled={disabled} onClick={() => onRemove(place)}>{editorMode ? 'Remove from archive' : '×'}</button>
      </li>)}
    </ul>}
    <div className={styles.combo}>
      <input id={`${id}-input`} type="text" role="combobox" autoComplete="off"
        aria-expanded={showList} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={showList && current >= 0 ? optionId(current) : undefined}
        placeholder={places ? editorMode ? 'Search names, regions, types or descriptions' : 'Search by name, region, type or description' : loadError ? 'Places unavailable' : 'Loading places…'}
        value={query} disabled={disabled || places === null || creating !== null}
        onChange={event => { setQuery(event.target.value); setOpen(true); setActive(0) }}
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={onKeyDown} />
      {showList && <ul id={listId} role="listbox" className={styles.options} aria-label="Matching places">
        {matches.map((place, index) => <li key={place.id} id={optionId(index)} role="option" aria-selected={index === current}
          className={index === current ? styles.active : undefined}
          // Keep focus in the input, so several places can be picked in a row.
          onMouseDown={event => event.preventDefault()}
          onMouseEnter={() => setActive(index)} onClick={() => pick(place)}>
          <strong>{place.name}</strong>
          {describePlace(place) && <span>{describePlace(place)}</span>}
          <span>{place.latitude != null && place.longitude != null ? 'On the map' : 'Not on the map yet'}</span>
        </li>)}
        {offerCreate && <li id={optionId(matches.length)} role="option" aria-selected={current === matches.length}
          className={[styles.createOption, current === matches.length ? styles.active : ''].join(' ')}
          onMouseDown={event => event.preventDefault()}
          onMouseEnter={() => setActive(matches.length)} onClick={() => startCreating()}>
          <strong>+ Create “{typed}” as a new place</strong>
          <span>{matches.length ? 'Or pick one of the places above' : 'No place in the archive matches yet'}</span>
        </li>}
      </ul>}
    </div>
    {creating !== null && <NewPlaceForm initialName={creating} places={places ?? []}
      onCreated={created}
      onUseExisting={place => { setCreating(null); if (!chosen.some(item => item.id === place.id)) pick(place) }}
      onCancel={() => setCreating(null)} />}
    {creating === null && places !== null && !disabled && <button type="button" className={styles.newPlaceButton}
      onClick={() => startCreating()}>+ New place</button>}
    {loadError && <p className={styles.error} role="alert">
      Places could not be loaded. <button type="button" onClick={() => setAttempt(attempt + 1)}>Try again</button>
    </p>}
    {places?.length === 0 && creating === null && <p className={styles.hint}>No places exist in the archive yet. Use “+ New place” to add the first.</p>}
    {hint && places?.length > 0 && <p className={styles.hint}>{hint}</p>}
  </div>
}
