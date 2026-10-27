import { useEffect, useMemo, useRef, useState } from 'react'
import { locationsApi } from '../services/locationsApi'
import { useArchive } from '../hooks/useArchive'
import { filterMapPlaces, hasCoordinates, mapHref } from '../services/mapPlaces'
import PlacesMap from './PlacesMap'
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
  return <details ref={menu} className={styles.documentFilter}>
    <summary>Show places from <strong>{value ? selected.data?.reference || `Document #${value}` : 'All documents'}</strong></summary>
    <div className={styles.documentMenu}>
      <form role="search" onSubmit={event => { event.preventDefault(); setQuery(draft.trim()); setPage(1) }}>
        <label htmlFor="map-document-search">Find a document</label>
        <div className={styles.searchRow}><input id="map-document-search" type="search" value={draft} onChange={event => setDraft(event.target.value)} placeholder="Reference or metadata" /><button>Search</button></div>
      </form>
      <button type="button" onClick={() => choose('')} aria-pressed={!value}>All documents</button>
      {request.loading ? <p role="status">Loading documents…</p> : request.error ? <p role="alert">Documents could not be loaded. <button onClick={request.retry}>Retry</button></p> : <>
        <ul>{request.data.items.map(document => <li key={document.id}><button type="button" aria-pressed={String(value) === String(document.id)} onClick={() => choose(document.id)}>{document.reference}</button></li>)}</ul>
        {request.data.items.length === 0 && <p>No matching documents.</p>}
        <nav aria-label="Document filter pages"><button disabled={page <= 1} onClick={() => setPage(page - 1)}>← Previous</button><span>Page {page}</span><button disabled={page * 10 >= request.data.total} onClick={() => setPage(page + 1)}>Next →</button></nav>
      </>}
    </div>
  </details>
}
function SelectedPlace({ id }) {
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
  return <article className={styles.selected}>
    {place.thumbnail && <ProtectedImage src={place.thumbnail} alt={`Photograph of ${place.name}`} loading="lazy" />}
    <p className={styles.kicker}>SELECTED PLACE</p><h2>{place.name}</h2>
    <p>{[place.kind, place.region].filter(Boolean).join(' · ')}</p>
    {place.modern_name && <p>Today: {place.modern_name}</p>}
    <a className={styles.explore} href={`#${new URLSearchParams({ view: 'location', id: place.id })}`}>Explore place →</a>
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
    ]).then(([mapped, all]) => { if (!controller.signal.aborted) setState({ key, mapped, unmapped: all.filter(place => !hasCoordinates(place)) }) })
      .catch(error => { if (!controller.signal.aborted) setState({ key, error }) })
    return () => controller.abort()
  }, [key, documentId])
  const current = state?.key === key ? state : null
  const mapped = useMemo(() => filterMapPlaces(current?.mapped || [], query).filter(hasCoordinates), [current, query])
  const unmapped = filterMapPlaces(current?.unmapped || [], query)
  const selected = mapped.find(place => String(place.id) === String(route.id))
  function select(id) { window.location.hash = mapHref(id, documentId) }
  return <div className={styles.page}>
    <header className={styles.heading}><div><p className={styles.kicker}>EXPLORE BY PLACE</p><h1>Map of places</h1><p>Follow the places behind the archive’s writings.</p></div><DocumentFilter value={documentId} onChange={id => { setQuery(''); window.location.hash = mapHref(null, id) }} /></header>
    {!current ? <p role="status">Loading the archive’s places…</p> : current.error ? <section role="alert"><h2>The places could not be loaded</h2><p>{current.error.message}</p><button onClick={() => setAttempt(attempt + 1)}>Try again</button></section> : <>
      <div className={styles.layout}>
        <section className={styles.mapColumn} aria-label="Map explorer">
          <div className={styles.mapToolbar}><span role="status">{mapped.length} {mapped.length === 1 ? 'place' : 'places'} on the map</span><button onClick={() => { setQuery(''); setReset(reset + 1); window.location.hash = mapHref(null, documentId) }}>Show all places</button></div>
          <PlacesMap places={mapped} selectedId={selected?.id} onSelect={select} reset={reset} />
          {!mapped.length && <p className={styles.empty} role="status">{query ? 'No mapped places match your search.' : documentId ? 'This document has no places with coordinates yet.' : 'No places have coordinates yet. Add coordinates to a place to put it on the map.'}</p>}
          <p className={styles.hint}>Select a marker or a place from the list. Scroll over the map or use + and − to zoom; drag to move the map.</p>
        </section>
        <aside className={styles.sidebar} aria-label="Places explorer">
          <h2>Places</h2><label className={styles.searchLabel} htmlFor="map-place-search">Find a place</label><input id="map-place-search" type="search" placeholder="Name, region, or modern name" value={query} onChange={event => setQuery(event.target.value)} />
          {selected && <SelectedPlace key={selected.id} id={selected.id} />}
          <details className={styles.listGroup} open><summary>Places on the map ({mapped.length})</summary>
          <ul className={styles.places}>{mapped.map(place => <li key={place.id}><button type="button" aria-pressed={selected?.id === place.id} onClick={() => select(place.id)}><span>{place.name}<small>{[place.kind, place.region].filter(Boolean).join(' · ')}</small></span><span className={styles.count}>{place.document_count} {place.document_count === 1 ? 'writing' : 'writings'}</span></button></li>)}</ul></details>
          {route.id && !selected && <p role="status">The selected place is not in these map results. <a href={`#${new URLSearchParams({ view: 'location', id: route.id })}`}>Open place →</a></p>}
          {unmapped.length > 0 && <details className={styles.unmapped}><summary>Not yet on the map ({unmapped.length})</summary><p>These places have no coordinates yet. Their archive pages are available.</p><ul>{unmapped.map(place => <li key={place.id}><a href={`#${new URLSearchParams({ view: 'location', id: place.id })}`}>{place.name} →</a></li>)}</ul></details>}
        </aside>
      </div>
    </>}
  </div>
}
