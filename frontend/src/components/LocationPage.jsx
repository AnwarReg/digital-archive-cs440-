import { useEffect, useId, useRef, useState } from 'react'
import PlaceDetail from './PlaceDetail'
import PlaceFlowHero from './PlaceFlowHero'
import PlaceGalleryCard from './PlaceGalleryCard'
import PageTray from './PageTray'
import ProtectedImage from './ProtectedImage'
import LocationDocumentPicker from './LocationDocumentPicker'
import { useLocationPhotoQueue } from '../hooks/useLocationPhotoQueue'
import { locationsApi } from '../services/locationsApi'
import { buildLocationPatch, buildLocationPayload, locationDraft } from '../services/locationForm'
import { linkLocationDocuments } from '../services/locationDocuments'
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

export function LocationsList() {
  const request = useLocations()
  const [creating, setCreating] = useState(false)
  const addButton = useRef(null)
  const collection = useRef(null)
  const showIntro = !creating && Boolean(request.data?.some(place => place.thumbnail?.startsWith('/api/')))
  const CollectionHeading = showIntro ? 'h2' : 'h1'
  function browsePlaces() {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    collection.current?.scrollIntoView({ block: 'start', behavior: reduced ? 'instant' : 'smooth' })
    collection.current?.focus({ preventScroll: true })
  }
  const restoreFocus = useRef(false)
  useEffect(() => {
    if (!creating && restoreFocus.current) {
      addButton.current?.focus()
      restoreFocus.current = false
    }
  }, [creating])
  function cancelCreate() { restoreFocus.current = true; setCreating(false) }
  return <div className={styles.page}>
    {showIntro && <PlaceFlowHero places={request.data} onBrowse={browsePlaces} />}
    <header ref={collection} tabIndex={-1} className={`${styles.heading} ${showIntro ? styles.collectionStart : ''}`}>
      <div><p className={styles.eyebrow}>EXPLORE BY PLACE</p><CollectionHeading>Places in the archive</CollectionHeading>
        <p className={styles.introduction}>The towns, forts, and landscapes behind the records.</p></div>
      <button ref={addButton} type="button" className={styles.primary} onClick={() => setCreating(true)} disabled={creating}>
        <span aria-hidden="true">＋</span> Add place
      </button>
    </header>
    {creating ? <LocationForm onCancel={cancelCreate} onSave={place => { window.location.hash = link('location', place.id) }} /> : <>
    <LoadState request={request} />
    {request.data && (request.data.length ? <>
      <div className={styles.galleryHeading}><p>{request.data.length} {request.data.length === 1 ? 'place' : 'places'} in the collection</p><span>Select a place to explore its photographs and records.</span></div>
      <ul className={bentoStyles.grid} aria-label="Places in the archive">{request.data.map((place, index) => <li key={place.id}><PlaceGalleryCard place={place} featured={index % 6 === 0} /></li>)}</ul>
    </> : <section className={styles.emptyPlaces}>
      <svg viewBox="0 0 32 40" aria-hidden="true"><path d="M16 2C8.3 2 2 8.3 2 16c0 10 14 22 14 22s14-12 14-22C30 8.3 23.7 2 16 2Z" /><circle cx="16" cy="15" r="5" /></svg>
      <p className={styles.eyebrow}>EVERY RECORD HAS A SETTING</p><h2>Add the first place</h2>
      <p>Start with a historical name. You can add context and coordinates now, or return to them later.</p>
      <button type="button" className={styles.primary} onClick={() => setCreating(true)}>Add a place</button>
    </section>)}
    </>}
  </div>
}

// Label / description / validation hierarchy adapted from 21st.dev's coss.com Field reference.
function LocationForm({ location, onSave, onCancel, onDelete, onPlaceChange }) {
  const creating = !location
  const formId = useId()
  const [draft, setDraft] = useState(() => locationDraft(location ?? {}))
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [savedPlace, setSavedPlace] = useState(null)
  const [existingPhotos, setExistingPhotos] = useState(() => [...(location?.images ?? [])].sort((a, b) => a.position - b.position || a.id - b.id))
  const [photoCaptions, setPhotoCaptions] = useState(() => Object.fromEntries((location?.images ?? []).map(image => [image.id, image.caption ?? ''])))
  const [photoBusy, setPhotoBusy] = useState(false)
  const [photoNotice, setPhotoNotice] = useState(null)
  const [documents, setDocuments] = useState(() => (location?.documents || []).map(document => ({ ...document, status: 'linked', error: null })))
  const photos = useLocationPhotoQueue({ locked: busy || Boolean(savedPlace) })
  const pending = useRef(null)
  const photoOperationPending = useRef(false)
  const errorMessage = useRef(null)
  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => { if (error) errorMessage.current?.focus() }, [error])
  async function refreshPlacePhotos({ savedCaptionId } = {}) {
    const updated = await locationsApi.get(location.id)
    const ordered = [...updated.images].sort((a, b) => a.position - b.position || a.id - b.id)
    setExistingPhotos(ordered)
    setSavedPlace(current => current ? { ...current, ...updated, images: ordered } : current)
    setPhotoCaptions(current => Object.fromEntries(ordered.map(image => [
      image.id,
      image.id === savedCaptionId ? image.caption ?? '' : current[image.id] ?? image.caption ?? '',
    ])))
    onPlaceChange?.(updated)
  }
  async function savePhotoCaption(image) {
    const caption = photoCaptions[image.id] ?? ''
    if (caption === (image.caption ?? '') || photoOperationPending.current || pending.current) return
    photoOperationPending.current = true
    setPhotoBusy(true)
    setPhotoNotice(null)
    try {
      await locationsApi.updateImage(location.id, image.id, { caption: caption.trim() || null })
      await refreshPlacePhotos({ savedCaptionId: image.id })
      setPhotoNotice({ kind: 'success', text: 'Photo caption saved.' })
    } catch (failure) {
      setPhotoNotice({ kind: 'error', text: failure.message })
    } finally {
      photoOperationPending.current = false
      setPhotoBusy(false)
    }
  }
  async function movePhoto(image, direction) {
    const index = existingPhotos.findIndex(item => item.id === image.id)
    const targetIndex = index + direction
    if (index < 0 || targetIndex < 0 || targetIndex >= existingPhotos.length || photoOperationPending.current || pending.current) return
    photoOperationPending.current = true
    setPhotoBusy(true)
    setPhotoNotice(null)
    try {
      const reordered = [...existingPhotos]
      const neighbor = reordered[targetIndex]
      reordered[targetIndex] = reordered[index]
      reordered[index] = neighbor
      await locationsApi.reorderImages(location.id, reordered.map(item => item.id))
      await refreshPlacePhotos()
      setPhotoNotice({ kind: 'success', text: 'Photo order saved.' })
    } catch (failure) {
      try { await refreshPlacePhotos() } catch { /* Keep the operation error visible. */ }
      setPhotoNotice({ kind: 'error', text: failure.message })
    } finally {
      photoOperationPending.current = false
      setPhotoBusy(false)
    }
  }
  async function removePhoto(image) {
    if (photoOperationPending.current || pending.current) return
    if (!window.confirm(`Delete this photo from “${location.name}”? This cannot be undone.`)) return
    if (photoOperationPending.current || pending.current) return
    photoOperationPending.current = true
    setPhotoBusy(true)
    setPhotoNotice(null)
    try {
      await locationsApi.deleteImage(location.id, image.id)
      await refreshPlacePhotos()
      setPhotoNotice({ kind: 'success', text: 'Photo deleted.' })
    } catch (failure) {
      setPhotoNotice({ kind: 'error', text: failure.message })
    } finally {
      photoOperationPending.current = false
      setPhotoBusy(false)
    }
  }
  async function save(event) {
    event.preventDefault()
    if (pending.current || photoOperationPending.current) return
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
  async function viewSavedPlace() {
    let base = savedPlace
    try {
      const fresh = await locationsApi.get(savedPlace.id)
      if (fresh) {
        base = fresh
        setSavedPlace(fresh)
      }
    } catch {
      // Keep the latest saved snapshot if the detail request is unavailable.
    }
    const images = new Map((base.images || []).map(image => [image.id, image]))
    photos.items.forEach(item => { if (item.image) images.set(item.image.id, item.image) })
    const linked = new Map((base.documents || []).map(document => [document.id, document]))
    documents.filter(document => document.status === 'linked').forEach(({ id, reference }) => linked.set(id, { id, reference }))
    onSave({ ...base, images: [...images.values()], documents: [...linked.values()] })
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
  return <form className={styles.editor} onSubmit={save} aria-labelledby={`${formId}-heading`} aria-busy={busy}>
    <header className={styles.formHeader}>
      <p className={styles.eyebrow}>{creating ? 'GIVE THE RECORDS A PLACE' : 'CARE FOR THE RECORD'}</p>
      <h2 id={`${formId}-heading`}>{creating ? 'Add a place' : 'Edit place'}</h2>
      <p>{creating ? 'Record a place as it appears in the archive. Only its name is required.' : 'Update this place’s details. Leave optional fields blank to clear them.'}</p>
    </header>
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
        {field('latitude', 'Latitude', { coordinates: true, placeholder: 'e.g. 5.175', hint: 'Between −90 and 90.' })}
        {field('longitude', 'Longitude', { coordinates: true, placeholder: 'e.g. −1.126', hint: 'Between −180 and 180.' })}
      </div>
    </fieldset>
    <fieldset disabled={busy} className={styles.formSection} aria-describedby={`${formId}-documents-hint`}>
      <legend>Linked documents <span className={styles.optional}>Optional</span></legend>
      <p id={`${formId}-documents-hint`} className={styles.sectionHint}>Choose the archival documents associated with this place. You can select multiple records across searches and pages.</p>
      <LocationDocumentPicker selected={documents} onChange={setDocuments} disabled={busy} />
    </fieldset>
    <fieldset disabled={busy} className={styles.formSection} aria-describedby={`${formId}-photos-hint`}>
      <legend>Photographs <span className={styles.optional}>Optional</span></legend>
      <p id={`${formId}-photos-hint`} className={styles.sectionHint}>Choose JPEG or PNG photographs, up to 20 MB each. New photos follow the saved photographs below.</p>
      {!creating && <div className={styles.savedPhotoEditor}>
        <h3>Saved photographs <span>{existingPhotos.length}</span></h3>
        {photoNotice && <p className={photoNotice.kind === 'error' ? styles.photoError : styles.photoSuccess} role={photoNotice.kind === 'error' ? 'alert' : 'status'}>{photoNotice.text}</p>}
        {existingPhotos.length === 0 ? <p className={styles.sectionHint}>No photographs have been added to this place yet.</p> : <ol className={styles.savedPhotos} aria-label={`Saved photographs of ${location.name}`}>
          {existingPhotos.map((image, index) => <li key={image.id}>
            <ProtectedImage className={styles.savedPhotoThumbnail} src={image.thumbnail_url} alt={`Photograph ${index + 1} of ${location.name}`} loading="lazy" />
            <div className={styles.savedPhotoFields}>
              <label htmlFor={`${formId}-photo-caption-${image.id}`}>Caption for photo {index + 1}</label>
              <input id={`${formId}-photo-caption-${image.id}`} value={photoCaptions[image.id] ?? ''}
                onChange={event => setPhotoCaptions(current => ({ ...current, [image.id]: event.target.value }))}
                onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }}
                disabled={photoBusy} placeholder="Add a caption" />
              <div className={styles.photoActions}>
                <button type="button" disabled={photoBusy || (photoCaptions[image.id] ?? '') === (image.caption ?? '')} onClick={() => savePhotoCaption(image)}>Save caption</button>
                <button type="button" aria-label={`Move photo ${index + 1} up`} disabled={photoBusy || index === 0} onClick={() => movePhoto(image, -1)}>↑ Move up</button>
                <button type="button" aria-label={`Move photo ${index + 1} down`} disabled={photoBusy || index === existingPhotos.length - 1} onClick={() => movePhoto(image, 1)}>↓ Move down</button>
                <button type="button" className={styles.removePhoto} disabled={photoBusy} onClick={() => removePhoto(image)}>Delete photo</button>
              </div>
            </div>
          </li>)}
        </ol>}
      </div>}
      <div className={styles.photoUpload}><PageTray queue={photos} heading="Selected photos" captions /></div>
      {savedPlace && <p role="status" className={styles.sectionHint}>Place details are saved. {photos.counts.uploaded || 0} of {photos.items.length} selected photos uploaded.</p>}
    </fieldset>
    <fieldset disabled={busy} className={styles.formFooter}>
      {error && <p ref={errorMessage} tabIndex={-1} role="alert" className={styles.error}>{error}</p>}
      <div className={styles.actions}>
        <button type="submit" className={styles.primary} disabled={photoBusy}>{busy ? (savedPlace ? 'Saving links and photos…' : creating ? 'Adding place…' : 'Saving…') : savedPlace ? 'Retry unfinished items' : creating ? 'Add place' : 'Save changes'}</button>
        {savedPlace ? <button type="button" onClick={viewSavedPlace}>View saved place</button> : <button type="button" onClick={onCancel}>{creating ? 'Cancel' : 'Cancel editing'}</button>}
        {!creating && onDelete && <button type="button" className={styles.deletePlace} onClick={onDelete}>Delete place</button>}
      </div>
    </fieldset>
  </form>
}

function DeletePlace({ location, onCancel }) {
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
      if (!controller.signal.aborted) window.location.hash = link('locations')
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

export default function LocationPage({ id }) {
  const request = useLocations(id ?? '')
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [notice, setNotice] = useState('')
  const place = request.data
  const page = useRef(null)
  function editPlace() { setEditing(true); setNotice(''); page.current?.scrollIntoView({ block: 'start' }) }
  return <div ref={page} className={styles.page}>
    <nav aria-label="Breadcrumb"><a href={link('locations')}>← All places</a></nav>
    <LoadState request={request} />
    {place && <>
      {editing ? <>
        <header className={styles.heading}><div><p className={styles.eyebrow}>PLACE IN THE ARCHIVE</p><h1>{place.name}</h1></div></header>
        <LocationForm location={place} onDelete={() => setDeleting(true)} onCancel={() => setEditing(false)} onPlaceChange={request.setData} onSave={updated => { request.setData(updated); setEditing(false); setNotice('Place details saved.'); page.current?.scrollIntoView({ block: 'start' }); }} />
      </> : <PlaceDetail place={place} notice={notice} onEdit={editPlace} onDelete={() => setDeleting(true)} />}
      {deleting && <DeletePlace location={place} onCancel={() => setDeleting(false)} />}
    </>}
  </div>
}
