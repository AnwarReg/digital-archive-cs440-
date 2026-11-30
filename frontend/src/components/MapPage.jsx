import { useEffect, useMemo, useRef, useState } from 'react'
import { locationsApi } from '../services/locationsApi'
import { useArchive } from '../hooks/useArchive'
import { filterMapPlaces, hasCoordinates, mapHref } from '../services/mapPlaces'
import PlacesMap from './PlacesMap'
import { PhotoLightbox } from './PlaceDetail'
import ProtectedImage from './ProtectedImage'
import styles from './MapPage.module.css'

function DocumentFilter({ value, onChange }) {
  const menu = useRef(null)
  const [draft, setDraft] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const request = useArchive('list', { q: query, page, page_size: 10 })
  const selected = useArchive('get', value || null)
  function choose(id) { onChange(id); menu.current.open = false }
  return <div className={styles.writingFilter}>
    <details ref={menu} className={styles.documentFilter}>
      <summary>Filter by writing</summary>
      <div className={styles.documentMenu}>
        <form role="search" onSubmit={event => { event.preventDefault(); setQuery(draft.trim()); setPage(1) }}>
          <label htmlFor="map-document-search">Find a writing</label>
          <div className={styles.searchRow}><input id="map-document-search" type="search" value={draft} onChange={event => { setDraft(event.target.value); if (!event.target.value.trim()) setQuery('') }} placeholder="Reference or keyword" /><button type="submit" disabled={!draft.trim()}>Search</button></div>
        </form>
        {!query ? <p>Search for a reference or keyword to find a writing.</p> : request.loading ? <p role="status">Searching writings…</p> : request.error ? <p role="alert">Writings could not be loaded. <button type="button" onClick={request.retry}>Retry</button></p> : <>
          <ul>{(request.data?.items || []).map(document => <li key={document.id}><button type="button" aria-pressed={String(value) === String(document.id)} onClick={() => choose(document.id)}>{document.reference}</button></li>)}</ul>
          {request.data?.items.length === 0 && <p role="status">No matching writings.</p>}
          {(request.data?.total || 0) > 10 && <nav aria-label="Writing search pages"><button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>← Previous</button><span>Page {page}</span><button type="button" disabled={page * 10 >= request.data.total} onClick={() => setPage(page + 1)}>Next →</button></nav>}
        </>}
      </div>
    </details>
    {value && <button type="button" className={styles.selectedWriting} onClick={() => onChange('')} aria-label={`Remove writing filter ${selected.data?.reference || value}`}>
      <span>{selected.data?.reference || `Writing #${value}`}</span><span aria-hidden="true">×</span>
    </button>}
  </div>

}
function SelectedPlace({ id, onClose, backLabel }) {
  const [photoIndex, setPhotoIndex] = useState(0)
  const [viewingPhoto, setViewingPhoto] = useState(false)
  const [state, setState] = useState(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    locationsApi.get(id, { signal: controller.signal }).then(data => { if (!controller.signal.aborted) setState({ id, data }) })
      .catch(error => { if (!controller.signal.aborted) setState({ id, error }) })
    return () => controller.abort()
  }, [id, attempt])
  const current = state?.id === id ? state : null
  if (!current) return <p role="status">Loading place…</p>
  if (current.error) return <p role="alert">{current.error.status === 404 ? 'Place not found. It may have been deleted.' : 'This place could not be loaded.'} <button onClick={() => { setState(null); setAttempt(attempt + 1) }}>Retry</button></p>
  const place = current.data
  const photos = [...(place.images || [])].sort((a, b) => a.position - b.position || a.id - b.id)
  const photo = photos[photoIndex]
  return <article className={styles.selected}>
    <button type="button" className={styles.closePlace} onClick={onClose}>← {backLabel}</button>
    {photo || place.thumbnail ? <div className={styles.photoGallery}>
      <button type="button" className={styles.openPhoto} onClick={() => setViewingPhoto(true)} aria-label={`Enlarge photograph of ${place.name}`}>
        <ProtectedImage key={photo?.id || place.thumbnail} src={photo?.image_url || place.thumbnail} alt={photo?.caption || `Photograph of ${place.name}`} />
        <span>View photo ⤢</span>
      </button>
      {viewingPhoto && <PhotoLightbox photo={photo || { image_url: place.thumbnail }} index={photoIndex} total={Math.max(1, photos.length)} name={place.name}
        allowZoom
        onPrevious={() => setPhotoIndex(index => Math.max(0, index - 1))}
        onNext={() => setPhotoIndex(index => Math.min(Math.max(0, photos.length - 1), index + 1))}
        onClose={() => setViewingPhoto(false)} />}
      {photos.length > 1 && <div className={styles.photoControls}>
        <button type="button" disabled={photoIndex === 0} onClick={() => setPhotoIndex(index => index - 1)} aria-label="Previous photo">←</button>
        <span role="status">{photoIndex + 1} / {photos.length}</span>
        <button type="button" disabled={photoIndex === photos.length - 1} onClick={() => setPhotoIndex(index => index + 1)} aria-label="Next photo">→</button>
      </div>}
      {photo?.caption && <p>{photo.caption}</p>}
    </div> : <p>No photographs added yet.</p>}
    <p className={styles.kicker}>SELECTED PLACE</p><h2>{place.name}</h2>
    <p>{[place.kind, place.region].filter(Boolean).join(' · ')}</p>
    {place.modern_name && <p>Today: {place.modern_name}</p>}
    {place.description && <p className={styles.placeDescription}>{place.description}</p>}
    {place.documents.length > 0 && <><h3>Connected writings</h3><ul>{place.documents.map(document => <li key={document.id}><a href={`#${new URLSearchParams({ view: 'document', id: document.id })}`}>{document.reference} →</a></li>)}</ul></>}
  </article>
}
export default function MapPage({ route }) {
  const [state, setState] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const [query, setQuery] = useState('')
  const [reset, setReset] = useState(0)
  const documentId = route.document_id || ''
  const key = `${documentId}:${attempt}`
  useEffect(() => {
    const controller = new AbortController()
    const params = documentId ? { document_id: documentId } : {}
    Promise.all([
      locationsApi.list({ signal: controller.signal, params: { ...params, has_coordinates: true } }),
      locationsApi.list({ signal: controller.signal, params }),
    ]).then(([mapped, all]) => { if (!controller.signal.aborted) setState({ key, mapped, all, unmapped: all.filter(place => !hasCoordinates(place)) }) })
      .catch(error => { if (!controller.signal.aborted) setState({ key, error }) })
    return () => controller.abort()
  }, [key, documentId])
  const current = state?.key === key ? state : null
  const mapped = useMemo(() => filterMapPlaces(current?.mapped || [], query).filter(hasCoordinates), [current, query])
  const searchResults = useMemo(() => filterMapPlaces(current?.all || [], query), [current, query])
  const unmapped = filterMapPlaces(current?.unmapped || [], query)
  const selected = (current?.all || []).find(place => String(place.id) === String(route.id))
  const selectedMapped = mapped.find(place => String(place.id) === String(route.id))
  function select(id) { window.location.hash = mapHref(id, documentId) }
  return <div className={styles.page}>
    <header className={styles.heading}><div><p className={styles.kicker}>EXPLORE BY PLACE</p><h1>Map of places</h1><p>Follow the places behind the archive’s writings.</p></div></header>
    {!current ? <p role="status">Loading the archive’s places…</p> : current.error ? <section role="alert"><h2>The places could not be loaded</h2><p>{current.error.message}</p><button onClick={() => setAttempt(attempt + 1)}>Try again</button></section> : <>
      <div className={styles.layout}>
        <section className={styles.mapColumn} aria-label="Map explorer">
          <div className={styles.mapToolbar}><DocumentFilter value={documentId} onChange={id => { setQuery(''); window.location.hash = mapHref(null, id) }} /><button onClick={() => { setQuery(''); setReset(reset + 1); window.location.hash = mapHref(null, documentId) }}>Show all places</button></div>
          <PlacesMap places={mapped} selectedId={selectedMapped?.id} onSelect={select} reset={reset} />
          {!mapped.length && <p className={styles.empty} role="status">{query ? searchResults.length ? 'These matching places do not have map coordinates yet. Select one from the results to view its details.' : 'No places match your search.' : documentId ? 'This document has no places with coordinates yet.' : 'No places have coordinates yet. Add coordinates to a place to put it on the map.'}</p>}
        </section>
        <aside className={styles.sidebar} aria-label="Places explorer">
          <h2>Places</h2><label className={styles.searchLabel} htmlFor="map-place-search">Find a place</label><input id="map-place-search" type="search" placeholder="Name, modern name, region, type or description" value={query} onChange={event => setQuery(event.target.value)} />
          {query.trim() && <section className={styles.placeSearchResults} aria-labelledby="place-search-results-heading">
            <div className={styles.resultsHeading}><h3 id="place-search-results-heading">Matching places</h3><span>{searchResults.length}</span></div>
            {searchResults.length ? <ul>{searchResults.map(place => <li key={place.id}><button type="button" aria-pressed={String(route.id) === String(place.id)} onClick={() => select(place.id)}>
              <span>{place.name}<small>{[place.kind, place.region, place.modern_name].filter(Boolean).join(' · ') || (hasCoordinates(place) ? 'Mapped place' : 'Not yet on the map')}</small></span>
              <span className={styles.resultArrow} aria-hidden="true">→</span>
            </button></li>)}</ul> : <p role="status">No places match “{query}”. Try a historical or modern name, region, or place type.</p>}
          </section>}
          {selected && <section className={styles.selectedPanel} aria-label={`Selected place: ${selected.name}`}>
            <SelectedPlace key={selected.id} id={selected.id} backLabel={query.trim() ? 'Back to results' : 'Clear selection'} onClose={() => { window.location.hash = mapHref(null, documentId) }} />
          </section>}

          {route.id && !selected && <p role="status">The selected place is not in these map results. <a href={`#${new URLSearchParams({ view: 'location', id: route.id })}`}>Open place →</a></p>}
          {unmapped.length > 0 && <details className={styles.unmapped}><summary>Places without map coordinates ({unmapped.length})</summary><p>These places can’t appear as map markers yet, but you can open their archive pages.</p><ul>{unmapped.map(place => <li key={place.id}><a href={`#${new URLSearchParams({ view: 'location', id: place.id })}`}>{place.name} →</a></li>)}</ul></details>}
        </aside>
      </div>
    </>}
  </div>
}
