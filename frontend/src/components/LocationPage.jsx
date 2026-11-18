import { useEffect, useId, useRef, useState } from 'react'
import PlaceDetail from './PlaceDetail'
import PlaceFlowHero from './PlaceFlowHero'
import EditorPageHeading from './EditorPageHeading'
import PlaceGalleryCard from './PlaceGalleryCard'
import PageTray from './PageTray'
import LocationDocumentPicker from './LocationDocumentPicker'
import LocationPhotoEditor from './LocationPhotoEditor'
import { useLocationPhotoQueue } from '../hooks/useLocationPhotoQueue'
import { navigateWithoutWarning, useLeaveWarning } from '../hooks/useLeaveWarning'
import { locationsApi } from '../services/locationsApi'
import CoordinateLookup from './CoordinateLookup'
import { buildLocationPatch, buildLocationPayload, locationDraft } from '../services/locationForm'
import { linkLocationDocuments } from '../services/locationDocuments'
import { matchesPlaceSearch } from '../services/placeSearch'
import styles from './LocationPage.module.css'
import bentoStyles from './BentoGallery.module.css'

const link = (view, id) => `#${new URLSearchParams({ view, ...(id != null ? { id } : {}) })}`

function useLocations(id) {
  const [attempt, setAttempt] = useState(0)
  const requestKey = `${id ?? 'list'}:${attempt}`
  const [state, setState] = useState(null)
  useEffect(() => {
    const controller = new AbortController()
    // Wrap the call so invalid route IDs become the same not-found state as a 404.
    Promise.resolve().then(() => id === undefined
      ? locationsApi.list({ signal: controller.signal })
      : locationsApi.get(id, { signal: controller.signal }))
      .then(data => { if (!controller.signal.aborted) setState({ data, requestKey }) })
      .catch(error => { if (!controller.signal.aborted) setState({ error, requestKey }) })
    return () => controller.abort()
  }, [id, requestKey])
  return { ...(state?.requestKey === requestKey ? state : { loading: true }), setData: data => setState({ data, requestKey }), retry: () => setAttempt(value => value + 1) }
}

function LoadState({ request }) {
  if (request.loading) return <p role="status">Loading places…</p>
  if (!request.error) return null
  return <section role="alert">
    <h1>{request.error.status === 404 ? 'Place not found' : 'Places could not be loaded'}</h1>
    <p>{request.error.status === 404 ? 'This place does not exist or has been deleted.' : request.error.message}</p>
    {request.error.status !== 404 && <button onClick={request.retry}>Try again</button>}
    <p><a href={link('locations')}>All places</a></p>
  </section>
}

// Only the editor area passes `editable`; the public reader shows no editing controls.
export function LocationsList({ editable = false, initialCreating = false }) {
  const request = useLocations()
  const [creating, setCreating] = useState(initialCreating)
  const [placeQuery, setPlaceQuery] = useState('')
  const [placePage, setPlacePage] = useState(1)
  const [deletingPlace, setDeletingPlace] = useState(null)
  const showIntro = !editable && !creating && Boolean(request.data?.some(place => place.thumbnail?.startsWith('/api/')))
  const CollectionHeading = showIntro ? 'h2' : 'h1'
  function cancelCreate() {
    if (initialCreating) navigateWithoutWarning(link('locations'))
    else setCreating(false)
  }
  const filteredPlaces = editable && request.data
    ? request.data.filter(place => matchesPlaceSearch(place, placeQuery))
    : request.data
  const placePageSize = 10
  const placePageCount = Math.max(1, Math.ceil((filteredPlaces?.length ?? 0) / placePageSize))
  const visiblePlaces = editable && filteredPlaces
    ? filteredPlaces.slice((placePage - 1) * placePageSize, placePage * placePageSize)
    : filteredPlaces
  useEffect(() => { setPlacePage(1) }, [placeQuery])
  useEffect(() => { if (placePage > placePageCount) setPlacePage(placePageCount) }, [placePage, placePageCount])
  return <div className={`${styles.page} ${initialCreating ? styles.addPlacePage : ''}`}>
    {showIntro && <PlaceFlowHero places={request.data} />}
    {editable
      ? <EditorPageHeading eyebrow={initialCreating ? 'ADD TO THE ARCHIVE' : 'ARCHIVE MANAGEMENT'} title={initialCreating ? 'Add places' : 'Edit places'}
        description={initialCreating ? 'Create a place and connect it to the records in the archive.' : 'Update place details, photographs, and connections to archival records.'} />
      : <header className={`${styles.heading} ${showIntro ? styles.collectionStart : ''}`}>
        <div><p className={styles.eyebrow}>EXPLORE BY PLACE</p><CollectionHeading>Places in the archive</CollectionHeading>
          <p className={styles.introduction}>The towns, forts, and landscapes behind the records.</p></div>
      </header>}
    {creating ? <LocationForm hideHeading={initialCreating} onCancel={cancelCreate} onSave={place => navigateWithoutWarning(link('location', place.id))} /> : <>
    <LoadState request={request} />
    {request.data && (request.data.length ? <>
      {editable ? <>
        <section className={styles.placeCatalog} aria-label="Choose a place to edit">
          <div className={styles.placeCatalogHeading}><div><p className={styles.placeKicker}>COLLECTION</p><h2>Choose a place</h2></div><span className={styles.placeCount}>{request.data.length} places</span></div>
          <label className={styles.placeSearch}><span className={styles.placeSearchLabel}>Search places</span><div className={styles.placeSearchBox}><span className={styles.placeSearchIcon} aria-hidden="true">⌕</span><input type="search" value={placeQuery} onChange={event => setPlaceQuery(event.target.value)} placeholder="Name, modern name, region, type or description" /></div></label>
          <p className={styles.placeResultCount} aria-live="polite">Showing {filteredPlaces.length ? (placePage - 1) * placePageSize + 1 : 0}–{Math.min(placePage * placePageSize, filteredPlaces.length)} of {filteredPlaces.length} matching {filteredPlaces.length === 1 ? 'place' : 'places'} ({request.data.length} total)</p>
        {filteredPlaces.length ? <><ul className={styles.placeList} aria-label="Places to edit">{visiblePlaces.map(place => <li className={styles.placeRow} key={place.id}>
          <a className={styles.placeRowLink} href={`#${new URLSearchParams({ view: 'location', id: String(place.id), edit: '1' })}`} aria-label={`Edit ${place.name}`}>
            <div className={styles.placeIdentity}><span className={styles.placePin} aria-hidden="true"><svg viewBox="0 0 24 30"><path d="M12 1.5a9 9 0 0 0-9 9c0 6.2 9 17.5 9 17.5s9-11.3 9-17.5a9 9 0 0 0-9-9Z" /><circle cx="12" cy="10.5" r="3.2" /></svg></span><div><p className={styles.placeRegion}>{place.region || place.kind || 'Place in the archive'}</p><h2>{place.name}</h2>{place.modern_name && <p className={styles.placeModern}>Modern name: {place.modern_name}</p>}</div></div>
          </a>
          <button type="button" className={styles.placeDelete} onClick={() => setDeletingPlace(place)} aria-label={`Delete place ${place.name}`}>Delete</button>
        </li>)}</ul><nav className={styles.placePagination} aria-label="Place list pages"><button type="button" disabled={placePage <= 1} onClick={() => setPlacePage(page => page - 1)}>← Previous</button><span>Page {placePage} of {placePageCount}</span><button type="button" disabled={placePage >= placePageCount} onClick={() => setPlacePage(page => page + 1)}>Next →</button></nav></> : <section className={styles.noPlaceResults} aria-live="polite"><h2>No matching places</h2><p>Try another name, region, or modern name.</p></section>}
        </section>
        {deletingPlace && <DeletePlace location={deletingPlace} onCancel={() => setDeletingPlace(null)} onDeleted={() => {
          request.setData(request.data.filter(place => place.id !== deletingPlace.id))
          setDeletingPlace(null)
        }} />}
      </> : <>
        <div className={styles.galleryHeading}><p>{request.data.length} {request.data.length === 1 ? 'place' : 'places'} in the collection</p><span>Select a place to explore its photographs and records.</span></div>
        <ul className={bentoStyles.grid} aria-label="Places in the archive">{request.data.map((place, index) => <li key={place.id}><PlaceGalleryCard place={place} featured={index % 6 === 0} /></li>)}</ul>
      </>}
    </> : <section className={styles.emptyPlaces}>
      <svg viewBox="0 0 32 40" aria-hidden="true"><path d="M16 2C8.3 2 2 8.3 2 16c0 10 14 22 14 22s14-12 14-22C30 8.3 23.7 2 16 2Z" /><circle cx="16" cy="15" r="5" /></svg>
      <p className={styles.eyebrow}>EVERY RECORD HAS A SETTING</p>
      {editable ? <>
        <h2>No places have been added</h2>
        <p>Use the Add places tab to create the first place in the archive.</p>
      </> : <><h2>No places yet</h2><p>Places connected to the records will appear here as the archive grows.</p></>}
    </section>)}
    </>}
  </div>
}

// Label / description / validation hierarchy adapted from 21st.dev's coss.com Field reference.
function LocationForm({ location, onSave, onCancel, onDelete, onPhotosChange, hideHeading = false }) {
  const creating = !location
  const formId = useId()
  const [initialDraft] = useState(() => locationDraft(location ?? {}))
  const [draft, setDraft] = useState(initialDraft)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [savedPlace, setSavedPlace] = useState(null)
  const [documents, setDocuments] = useState(() => (location?.documents || []).map(document => ({ ...document, status: 'linked', error: null })))
  const photos = useLocationPhotoQueue({ locked: busy || Boolean(savedPlace) })
  // The photo queue warns about its own unsaved photos; this covers the fields and links.
  const fieldsChanged = !savedPlace && Object.keys(draft).some(key => draft[key] !== initialDraft[key])
  useLeaveWarning(busy || fieldsChanged || documents.some(document => document.status !== 'linked'))
  const pending = useRef(null)
  const errorMessage = useRef(null)
  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => { if (error) errorMessage.current?.focus() }, [error])
  async function save(event) {
    event.preventDefault()
    if (pending.current || photoBusy) return
    const result = creating ? buildLocationPayload(draft) : buildLocationPatch(location, draft)
    if (result.error) { setError(result.error); return }
    setError(null)
    setBusy(true)
    const controller = new AbortController()
    pending.current = controller
    let committed = savedPlace
    try {
      const options = { signal: controller.signal }
      if (!committed) {
        committed = creating
          ? await locationsApi.create(result.payload, options)
          : await locationsApi.update(location.id, result.payload, options)
        if (controller.signal.aborted) return
        setSavedPlace(committed)
      }
      const linked = await linkLocationDocuments(committed.id, documents, {
        ...options,
        onItem: (id, patch) => setDocuments(items => items.map(document => document.id === id ? { ...document, ...patch } : document)),
      })
      if (controller.signal.aborted) return
      const uploaded = await photos.upload(committed.id, options)
      if (controller.signal.aborted) return
      if (linked.failed || uploaded.failed) {
        const failures = [linked.failed && `${linked.failed} document ${linked.failed === 1 ? 'link' : 'links'}`, uploaded.failed && `${uploaded.failed} ${uploaded.failed === 1 ? 'photo' : 'photos'}`].filter(Boolean).join(' and ')
        setError(`Place saved, but ${failures} need attention. Retry unfinished items, or view the saved place. Successful links and photos are retained.`)
        return
      }
      const updated = photos.items.length || documents.length ? await locationsApi.get(committed.id, options) : committed
      if (!controller.signal.aborted) onSave(updated)
    } catch (failure) {
      if (!controller.signal.aborted) setError(`${committed ? 'Place saved. ' : ''}${failure.message}`)
    } finally {
      pending.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  function viewSavedPlace() {
    const images = new Map((savedPlace.images || []).map(image => [image.id, image]))
    photos.items.forEach(item => { if (item.image) images.set(item.image.id, item.image) })
    const linked = new Map((savedPlace.documents || []).map(document => [document.id, document]))
    documents.filter(document => document.status === 'linked').forEach(({ id, reference }) => linked.set(id, { id, reference }))
    onSave({ ...savedPlace, images: [...images.values()], documents: [...linked.values()] })
  }
  function cancel() {
    const unsaved = fieldsChanged || documents.some(document => document.status !== 'linked') || photos.items.some(item => item.status !== 'uploaded')
    if (unsaved && !window.confirm('Discard unsaved place details and selected uploads? Photo deletions already saved will remain.')) return
    onCancel()
  }
  function field(name, label, { hint, placeholder, coordinates = false, multiline = false } = {}) {
    const id = `${formId}-${name}`
    const attributes = {
      id, name, value: draft[name], placeholder,
      'aria-describedby': hint ? `${id}-hint` : undefined,
      onChange: event => setDraft(current => ({ ...current, [name]: event.target.value })),
    }
    return <div className={multiline ? styles.wideField : styles.field}>
      <label htmlFor={id}>{label}{name === 'name' && <span className={styles.required}>Required</span>}</label>
      {multiline ? <textarea {...attributes} rows={4} /> : <input {...attributes}
        required={name === 'name'} autoFocus={name === 'name'} type={coordinates ? 'number' : 'text'}
        step={coordinates ? 'any' : undefined}
        min={coordinates ? (name === 'latitude' ? -90 : -180) : undefined}
        max={coordinates ? (name === 'latitude' ? 90 : 180) : undefined} />}
      {hint && <p id={`${id}-hint`} className={styles.fieldHint}>{hint}</p>}
    </div>
  }
  return <form className={styles.editor} onSubmit={save} aria-labelledby={hideHeading ? undefined : `${formId}-heading`} aria-label={hideHeading ? 'Add a place' : undefined} aria-busy={busy}>
    {!hideHeading && <header className={styles.formHeader}>
      <p className={styles.eyebrow}>{creating ? 'GIVE THE RECORDS A PLACE' : 'CARE FOR THE RECORD'}</p>
      <h2 id={`${formId}-heading`}>{creating ? 'Add a place' : 'Edit place'}</h2>
      <p>{creating ? 'Record a place as it appears in the archive. Only its name is required.' : 'Update this place’s details. Leave optional fields blank to clear them.'}</p>
    </header>}
    <fieldset disabled={busy || Boolean(savedPlace)} className={styles.formSection}>
      <legend>Place details</legend>
      <div className={styles.fields}>
        {field('name', 'Historical name', { placeholder: 'e.g. Annamaboe', hint: 'Use the name as written in the records.' })}
        {field('modern_name', 'Modern name', { placeholder: 'e.g. Anomabu, Ghana', hint: 'The name a researcher would use today.' })}
        {field('kind', 'Kind of place', { placeholder: 'e.g. Fort, town, region' })}
        {field('region', 'Region', { placeholder: 'e.g. Gold Coast' })}
        {field('description', 'Description', { multiline: true, placeholder: 'Add historical context or a note to help researchers identify this place.' })}
      </div>
    </fieldset>
    <fieldset disabled={busy || Boolean(savedPlace)} className={styles.formSection} aria-describedby={`${formId}-coordinates-hint`}>
      <legend>Coordinates <span className={styles.optional}>Optional</span></legend>
      <p id={`${formId}-coordinates-hint`} className={styles.sectionHint}>Enter decimal degrees for a map position. Supply both coordinates, or leave both blank.</p>
      <div className={styles.fields}>
        {field('latitude', 'Latitude', { coordinates: true, placeholder: 'e.g. 5.175', hint: 'Between -90 and 90.' })}
        {field('longitude', 'Longitude', { coordinates: true, placeholder: 'e.g. -1.126', hint: 'Between -180 and 180.' })}
      </div>
    <CoordinateLookup place={draft} disabled={busy || Boolean(savedPlace)} onSelect={({ latitude, longitude }) => setDraft(d => ({ ...d, latitude: String(latitude), longitude: String(longitude) }))} />
    </fieldset>
    <fieldset disabled={busy} className={styles.formSection} aria-describedby={`${formId}-documents-hint`}>
      <legend>Linked documents <span className={styles.optional}>Optional</span></legend>
      <p id={`${formId}-documents-hint`} className={styles.sectionHint}>Choose the archival documents associated with this place. You can select multiple records across searches and pages.</p>
      <LocationDocumentPicker selected={documents} onChange={setDocuments} disabled={busy} />
    </fieldset>
    <fieldset disabled={busy} className={styles.formSection} aria-describedby={`${formId}-photos-hint`}>
      <legend>Photographs <span className={styles.optional}>Optional</span></legend>
      {location && <LocationPhotoEditor location={location} disabled={busy || Boolean(savedPlace)} onChange={onPhotosChange} onBusy={setPhotoBusy} />}
      <p id={`${formId}-photos-hint`} className={styles.sectionHint}>Choose multiple JPEG or PNG photos, up to 20 MB each. Add captions and arrange them before saving. New photos follow any already saved for this place.</p>
      <div className={styles.photoUpload}><PageTray queue={photos} heading="Selected photos" captions allowPreparation={false} /></div>
      {savedPlace && <p role="status" className={styles.sectionHint}>Place details are saved. {photos.counts.uploaded || 0} of {photos.items.length} selected photos uploaded.</p>}
    </fieldset>
    <fieldset disabled={busy || photoBusy} className={styles.formFooter}>
      {error && <p ref={errorMessage} tabIndex={-1} role="alert" className={styles.error}>{error}</p>}
      <div className={styles.actions}>
        <button type="submit" className={styles.primary}>{busy ? (savedPlace ? 'Saving links and photos…' : creating ? 'Adding place…' : 'Saving…') : savedPlace ? 'Retry unfinished items' : creating ? 'Add place' : 'Save changes'}</button>
        {savedPlace ? <button type="button" onClick={viewSavedPlace}>View saved place</button> : <button type="button" onClick={cancel}>{creating ? 'Cancel' : 'Cancel editing'}</button>}
        {!creating && onDelete && <button type="button" className={styles.deletePlace} onClick={onDelete}>Delete place</button>}
      </div>
    </fieldset>
  </form>
}

function DeletePlace({ location, onCancel, onDeleted }) {
  const dialog = useRef(null)
  const pending = useRef(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  useEffect(() => {
    dialog.current.showModal()
    return () => pending.current?.abort()
  }, [])
  async function remove() {
    setBusy(true)
    setError(null)
    const controller = new AbortController()
    pending.current = controller
    try {
      await locationsApi.remove(location.id, { signal: controller.signal })
      if (!controller.signal.aborted) {
        if (onDeleted) onDeleted()
        else navigateWithoutWarning(link('locations'))
      }
    } catch (failure) {
      if (!controller.signal.aborted) { setError(failure.message); setBusy(false) }
    }
  }
  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="delete-place-heading" aria-describedby="delete-place-description"
    onCancel={event => { event.preventDefault(); if (!busy) onCancel() }}>
    <h2 id="delete-place-heading">Delete {location.name}?</h2>
    <p id="delete-place-description">This place will disappear from the archive’s places, document links, and search filters. Its record, photographs, and stored associations will be retained for recovery.</p>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    <div className={styles.actions}><button type="button" disabled={busy} onClick={onCancel} autoFocus>Keep place</button><button type="button" disabled={busy} onClick={remove}>{busy ? 'Deleting…' : 'Confirm delete'}</button></div>
  </dialog>
}

export default function LocationPage({ id, editable = false, startEditing = false }) {
  const request = useLocations(id ?? '')
  const [editing, setEditing] = useState(startEditing)
  const [deleting, setDeleting] = useState(false)
  const [notice, setNotice] = useState('')
  const place = request.data
  const page = useRef(null)
  function editPlace() { setEditing(true); setNotice(''); page.current?.scrollIntoView({ block: 'start' }) }
  return <div ref={page} className={`${styles.page} ${editable && editing ? styles.editPlaceFormPage : ''}`}>
    <nav aria-label="Breadcrumb"><a href={link('locations')}>← All places</a></nav>
    <LoadState request={request} />
    {place && <>
      {editing ? <>
        <header className={styles.heading}><div><p className={styles.eyebrow}>PLACE IN THE ARCHIVE</p><h1>{place.name}</h1></div></header>
        <LocationForm location={place} onPhotosChange={request.setData} onDelete={() => setDeleting(true)} onCancel={() => setEditing(false)} onSave={updated => { request.setData(updated); setEditing(false); setNotice('Place details saved.'); page.current?.scrollIntoView({ block: 'start' }); }} />
      </> : editable
        ? <PlaceDetail place={place} notice={notice} onEdit={editPlace} onDelete={() => setDeleting(true)} />
        : <PlaceDetail place={place} />}
      {deleting && <DeletePlace location={place} onCancel={() => setDeleting(false)} />}
    </>}
  </div>
}
