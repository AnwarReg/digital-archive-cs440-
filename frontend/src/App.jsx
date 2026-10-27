import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useArchive } from './hooks/useArchive'
import ScanViewer from './components/ScanViewer'
import ProtectedImage from './components/ProtectedImage'
import UploadPages from './components/UploadPages'
import EditFiles from './components/EditFiles'
import EditFileLink from './components/EditFileLink'
import HomeShowcase from './components/HomeShowcase'
import FilterCombobox from './components/FilterCombobox'
import DocumentCardPreview from './components/DocumentCardPreview'
import LocationPage, { LocationsList } from './components/LocationPage'
import { locationsApi } from './services/locationsApi'
import { locationFilterOptions } from './services/browseFilters'
import { documentsApi } from './services/documentsApi'
import { exactSearchPhrase, findQuotedPhraseMatch, firstMatchingPage, orderPages, pageImageUrl, pageLabel, pageSubtitle } from './services/documentPages'
import styles from './App.module.css'
import browseStyles from './components/BrowsePage.module.css'
import cardStyles from './components/DocumentCard.module.css'
import galleryStyles from './components/PlaceGalleryCard.module.css'

const PAGE_SIZE = 6
const emptyFilters = { authors: '', subjects: '', location_id: '', year_from: '', year_to: '' }
const recognitionLabels = { pending: 'Text recognition queued', processing: 'Reading text', done: 'Text available', failed: 'Text recognition failed', cancelled: 'Text recognition cancelled' }

function RequestState({ request }) {
  if (request.loading) return <p className={styles.notice} role="status">
    <span className={styles.noticeRule} aria-hidden="true" />Reading the archive…
  </p>
  if (request.error) return <div className={styles.notice} role="alert">
    <p className={styles.noticeTitle}>{request.error.status === 501 ? 'Not available yet' : request.error.status === 404 ? 'Not found' : 'The archive could not be reached'}</p>
    <p>{request.error.message}</p>
    <button onClick={request.retry}>Try again</button>
  </div>
  return null
}
function Thumbnail({ src, alt, className = styles.thumbnail }) {
  const [failed, setFailed] = useState(false)
  const handleError = useCallback(() => setFailed(true), [])
  if (failed || !src) return <div className={className}>Image unavailable</div>
  return <ProtectedImage className={className} loading="lazy" src={src} alt={alt} onError={handleError} />
}
// documents carry a year range, either end of which may be unrecorded.
function formatYears({ year_from: from, year_to: to }) {
  if (from == null && to == null) return null
  if (from == null) return `Until ${to}`
  if (to == null || to === from) return String(from)
  return `${from} – ${to}`
}
function DocumentCard({ document, places, query = '', destination, heading = 'h3', showRecognition = false, variant = 'standard' }) {
  const years = formatYears(document)
  const Heading = heading
  if (variant === 'bento') return <article className={cardStyles.bentoCard}>
    <a className={galleryStyles.card} href={destination || href({ view: 'document', id: document.id })} aria-label={`Read document ${document.reference}`}>
      <DocumentCardPreview document={document} places={places} immersive />
      <div className={galleryStyles.caption}>
        <p className={galleryStyles.region}>{years || 'Archival document'}</p>
        <Heading title={document.reference}><Highlight text={document.reference} query={query} /></Heading>
        <p className={galleryStyles.modernName}>{document.authors.join(', ') || document.locations.join(' · ') || document.subjects.join(' · ') || 'Explore the archival record.'}</p>
        <span className={galleryStyles.explore} aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 12h16m-6-6 6 6-6 6" /></svg></span>
      </div>
    </a>
    <div className={cardStyles.editAction}><EditFileLink id={document.id} reference={document.reference} /></div>
  </article>
  return <article className={cardStyles.card}>
    <a className={cardStyles.link} href={destination || href({ view: 'document', id: document.id })} aria-label={`Read document ${document.reference}`}>
      <DocumentCardPreview document={document} places={places} />
      <div className={cardStyles.body}>
        {years && <p className={cardStyles.years}><Highlight text={years} query={query} /></p>}
        <Heading><Highlight text={document.reference} query={query} /></Heading>
        {document.authors.length > 0 && <p className={cardStyles.authors}><Highlight text={document.authors.join(', ')} query={query} /></p>}
        {document.subjects.length > 0 && <p className={cardStyles.metadata}><span>Subjects</span><Highlight text={document.subjects.join(' · ')} query={query} /></p>}
        {document.locations.length > 0 && <p className={cardStyles.metadata}><span>Places</span><Highlight text={document.locations.join(' · ')} query={query} /></p>}
        {document.summary && <p className={cardStyles.summary}>{document.summary}</p>}
        {query && document.match_source === 'metadata' && <p className={cardStyles.match}>
          Search match{document.metadata_match?.field && document.metadata_match.field !== 'Metadata' ? ` · ${document.metadata_match.field}` : ''}: <Highlight text={document.metadata_match?.value || document.snippet || ''} query={query} />
        </p>}
        {query && document.match_source === 'ocr' && document.snippet && <p className={cardStyles.match}>
          Extracted text: <Highlight text={document.snippet} query={query} />
        </p>}
        <span className={cardStyles.readMore}>Read document <span aria-hidden="true">→</span></span>
        {showRecognition && <span className={cardStyles.recognition} data-status={document.ocr_status || 'none'}>{recognitionLabels[document.ocr_status] || 'Text not processed'}</span>}
      </div>
    </a>
    <div className={cardStyles.editAction}><EditFileLink id={document.id} reference={document.reference} /></div>
  </article>
}
function readRoute() { return Object.fromEntries(new URLSearchParams(window.location.hash.slice(1))) }
function href(params) { return `#${new URLSearchParams(Object.entries(params).filter(([, value]) => value !== '' && value != null))}` }
function Highlight({ text, query }) {
  if (!query?.trim()) return text
  const quoted = exactSearchPhrase(query)
  const term = quoted || query.trim()
  const match = quoted ? findQuotedPhraseMatch(text, quoted) : null
  const index = quoted ? (match?.index ?? -1) : text.toLowerCase().indexOf(term.toLowerCase())
  if (index < 0) return text
  const length = match ? match.length : term.length
  return <>{text.slice(0, index)}<mark>{text.slice(index, index + length)}</mark><Highlight text={text.slice(index + length)} query={query} /></>
}
function Search({ route, large = false }) {
  return <form className={`${styles.search} ${large ? styles.largeSearch : ''}`} onSubmit={event => { event.preventDefault(); window.location.hash = href({ view: 'browse', q: new FormData(event.currentTarget).get('q').trim() }) }}>
    <label className={styles.srOnly} htmlFor={large ? 'home-search' : 'archive-search'}>Search metadata and extracted text</label>
    <input key={route.q || ''} id={large ? 'home-search' : 'archive-search'} name="q" defaultValue={route.q || ''} placeholder="Search a place, reference, subject, or phrase…" type="search" />
    <button type="submit">Search <span aria-hidden="true">→</span></button>
  </form>
}
function Home({ route }) {
  return <>
    <HomeShowcase initialQuery={route.q || ''} />
  </>
}
function Browse({ route }) {
  const defaultSort = route.q ? 'relevance' : 'reference'
  const resultsRequest = useArchive('list', { ...route, sort: route.sort || defaultSort, page_size: PAGE_SIZE })
  const filterOptionsRequest = useArchive('filters')
  const filterOptions = filterOptionsRequest.data
  const result = resultsRequest.data
  const [filters, setFilters] = useState({ ...emptyFilters, ...route })
  const [locations, setLocations] = useState([])
  const [locationsError, setLocationsError] = useState(null)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [filterReset, setFilterReset] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    locationsApi.list({ signal: controller.signal }).then(setLocations).catch(error => {
      if (!controller.signal.aborted) setLocationsError(error)
    })
    return () => controller.abort()
  }, [])
  const locationOptions = locationFilterOptions(filterOptions?.locations, locations)
  const invalidLocation = filters.location_id && !/^[1-9]\d*$/.test(String(filters.location_id))
  const invalidRange = filters.year_from && filters.year_to && Number(filters.year_from) > Number(filters.year_to)
  function update(patch) { window.location.hash = href({ ...route, ...patch, view: 'browse' }) }
  const openDocument = id => href({ ...route, view: 'document', id, image: '' })

  const activeKeys = Object.keys(emptyFilters).filter(key => route[key])
  const filterLabels = { authors: 'Author', subjects: 'Subject', location_id: 'Place', year_from: 'From year', year_to: 'To year' }
  return <div className={browseStyles.page}>
    <header className={browseStyles.heading}>
      <p className={browseStyles.eyebrow}>EXPLORE THE COLLECTION</p>
      <h1>{route.q ? `Results for “${route.q}”` : 'Browse documents'}</h1>
      <p className={browseStyles.introduction}>Find a writing, read its pages, and follow the places and people within the records.</p>
      <Search route={route} />
    </header>
    <div className={browseStyles.layout}>
      <aside className={browseStyles.filters} aria-label="Document filters">
        <button type="button" className={browseStyles.mobileToggle} aria-expanded={filtersOpen} aria-controls="browse-filter-fields" onClick={() => setFiltersOpen(value => !value)}>
          <span>Refine your search{activeKeys.length > 0 && ` (${activeKeys.length})`}</span><span aria-hidden="true">{filtersOpen ? '−' : '+'}</span>
        </button>
        <div id="browse-filter-fields" className={browseStyles.filterBody} data-open={filtersOpen}>
          <h2>Refine your search</h2>
          <p className={browseStyles.filterIntroduction}>Combine fields to narrow the collection.</p>
          <form onSubmit={event => {
            event.preventDefault()
            if (!invalidRange && !invalidLocation) update({
              ...Object.fromEntries(Object.keys(emptyFilters).map(key => [key, filters[key]])), page: 1,
            })
          }}>
            {filterOptionsRequest.error && <RequestState request={filterOptionsRequest} />}
            {[
              ['authors', 'Author', 'Any author'], ['subjects', 'Subject', 'Any subject'],
            ].map(([key, label, placeholder]) => {
              const options = [{ value: '', label: placeholder }, ...(filterOptions?.[key] || []).map(value => ({ value, label: value }))]
              if (filters[key] && !options.some(option => option.value === filters[key])) options.push({ value: filters[key], label: `${filters[key]} (not currently listed)` })
              return <div className={browseStyles.filterField} key={`${key}:${filterReset}`}>
                <FilterCombobox label={label} name={key} value={filters[key]} options={options}
                  placeholder={filterOptionsRequest.loading ? 'Loading options…' : placeholder}
                  disabled={filterOptionsRequest.loading || Boolean(filterOptionsRequest.error)}
                  onChange={value => setFilters(current => ({ ...current, [key]: value }))} />
              </div>
            })}
            <div className={browseStyles.filterField} key={`location:${filterReset}`}>
              <FilterCombobox label="Location" name="location_id" value={filters.location_id}
                options={[
                  { value: '', label: 'Any place' }, ...locationOptions,
                  ...(filters.location_id && !locationOptions.some(option => option.value === String(filters.location_id))
                    ? [{ value: String(filters.location_id), label: `Place ${filters.location_id} (not currently listed)` }] : []),
                ]}
                placeholder={filterOptionsRequest.loading ? 'Loading places…' : 'Any place'}
                disabled={filterOptionsRequest.loading || Boolean(filterOptionsRequest.error)}
                hint="Type a historical or modern place name, then select a match."
                onChange={value => setFilters(current => ({ ...current, location_id: value }))} />
            </div>
            <fieldset className={browseStyles.yearRange}>
              <legend>Year range</legend>
              <div className={browseStyles.yearFields}>
                <label>From<input type="number" min="1" max="9999" inputMode="numeric" placeholder={filterOptions?.year_min ?? 'Earliest'} value={filters.year_from}
                  aria-invalid={Boolean(invalidRange)} aria-describedby={invalidRange ? 'browse-year-error' : undefined}
                  onChange={event => setFilters({ ...filters, year_from: event.target.value })} /></label>
                <label>To<input type="number" min="1" max="9999" inputMode="numeric" placeholder={filterOptions?.year_max ?? 'Latest'} value={filters.year_to}
                  aria-invalid={Boolean(invalidRange)} aria-describedby={invalidRange ? 'browse-year-error' : undefined}
                  onChange={event => setFilters({ ...filters, year_to: event.target.value })} /></label>
              </div>
            </fieldset>
            {invalidRange && <p id="browse-year-error" className={browseStyles.filterError} role="alert">The end year must be on or after the start year.</p>}
            {invalidLocation && <p id="browse-location-error" className={browseStyles.filterError} role="alert">Choose a place from the list, or select Any place.</p>}
            {locationsError && <p className={browseStyles.fieldHint} role="status">Modern place names could not be loaded. Historical-name filtering is still available.</p>}
            <div className={browseStyles.filterActions}>
              <button type="submit" className={browseStyles.primary} disabled={Boolean(invalidRange || invalidLocation)}>Apply filters</button>
              <button type="button" className={browseStyles.clearFilters} onClick={() => {
                setFilters({ ...emptyFilters })
                setFilterReset(value => value + 1)
                window.location.hash = href({ view: 'browse', q: route.q, sort: route.sort })
              }}>Clear filters</button>
            </div>
          </form>
          <p className={browseStyles.filterNote}>Search includes document details and available transcribed text.</p>
        </div>
      </aside>
      <section className={browseStyles.resultsArea} aria-label="Search results">
        {!result ? <RequestState request={resultsRequest} /> : <>
          <div className={browseStyles.toolbar}>
            <p><strong>{result.total}</strong> {route.q || activeKeys.length ? 'matching ' : ''}{result.total === 1 ? 'document' : 'documents'}
              {result.total > 0 && <small>Showing {(result.page - 1) * result.page_size + 1}–{Math.min(result.page * result.page_size, result.total)} of {result.total}</small>}
            </p>
            <label>Sort by <select value={route.sort || defaultSort} onChange={event => update({ sort: event.target.value, page: 1 })}>
              {route.q && <option value="relevance">Best match</option>}
              <option value="reference">Archive reference</option>
              <option value="year_from">Year: oldest first</option>
              <option value="year_newest">Year: newest first</option>
              <option value="created_at">Recently added</option>
            </select></label>
          </div>
          {activeKeys.length > 0 && <nav className={browseStyles.activeFilters} aria-label="Applied filters">{activeKeys.map(key => {
            const value = key === 'location_id'
              ? locations.find(location => String(location.id) === String(route[key]))?.name || route[key]
              : route[key]
            return <a key={key} href={href({ ...route, [key]: '', page: 1 })} aria-label={`Remove ${filterLabels[key]} filter ${value}`}><span>{filterLabels[key]}: {value}</span><span aria-hidden="true">×</span></a>
          })}</nav>}
          {!result.total ? <div className={browseStyles.empty}>
            <h2>No matching documents</h2><p>Try broader terms or clear some filters.</p>
            <a href={href({ view: 'browse' })}>Clear search →</a>
          </div> : <>
            <div className={browseStyles.results}>{result.items.map(document => <DocumentCard key={document.id}
              document={document} places={locations} query={route.q} destination={openDocument(document.id)} heading="h2" showRecognition />)}</div>
            {result.total > result.page_size && <nav className={browseStyles.pagination} aria-label="Results pages">
              <button type="button" disabled={result.page <= 1} onClick={() => update({ page: result.page - 1 })}>← Previous</button>
              <span>Page {result.page} of {Math.ceil(result.total / result.page_size)}</span>
              <button type="button" disabled={(result.page * result.page_size) >= result.total} onClick={() => update({ page: result.page + 1 })}>Next →</button>
            </nav>}
          </>}
        </>}
      </section>
    </div>
  </div>
}
const PinIcon = () => <svg className={styles.pin} viewBox="0 0 12 16" aria-hidden="true"><path d="M6 0a6 6 0 0 0-6 6c0 4.5 6 10 6 10s6-5.5 6-10a6 6 0 0 0-6-6Zm0 8.5A2.5 2.5 0 1 1 6 3.5a2.5 2.5 0 0 1 0 5Z" /></svg>
// Linked places as chips; hovering or focusing one shows its card (SRS Figure 4). Details come from
// the locations list; the map in the card is a placeholder until the Map view exists.
function PlacesOfFile({ locations }) {
  const [details, setDetails] = useState({})
  const [detailsError, setDetailsError] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    locationsApi.list({ signal: controller.signal })
      .then(all => setDetails(Object.fromEntries(all.map(location => [location.id, location]))))
      .catch(error => { if (error.name !== 'AbortError') setDetailsError(true) })
    return () => controller.abort()
  }, [])
  return <section className={styles.places} aria-labelledby="places-heading">
    <h3 id="places-heading" className={styles.cardLabel}>Places of this file</h3>
    <ul>{locations.map(location => {
      const place = details[location.id]
      const hasCoordinates = place?.latitude != null && place?.longitude != null
      const meta = [place?.kind, place?.region, place?.modern_name && `today ${place.modern_name}`].filter(Boolean).join(' · ')
      return <li key={location.id} className={styles.place}>
        <a className={styles.placeChip} href={href({ view: 'location', id: location.id })} aria-describedby={`place-card-${location.id}`}>
          <PinIcon />{location.name}
        </a>
        <div className={styles.placeCard} id={`place-card-${location.id}`} role="tooltip">
          <strong>{location.name}</strong>
          {meta && <span>{meta}</span>}
<div className={`${styles.placeMap} ${hasCoordinates ? '' : styles.placeMapUnavailable}`}>
  {hasCoordinates
    ? <PinIcon />
    : <small>{place
      ? 'Not on the map yet · Coordinates have not been added'
      : detailsError
        ? 'Place details could not be loaded'
        : 'Loading place details…'}</small>}
  {hasCoordinates && <small>Map preview arrives with the Map view</small>}
</div>
<a href={href({ view: 'location', id: location.id })} tabIndex={-1}>Open location →</a>
        </div>
      </li>
    })}</ul>
  </section>
}
function Document({ route }) {
  const id = /^[1-9]\d*$/.test(route.id ?? '') ? route.id : null
  const documentRequest = useArchive('get', id)
  const pagesRequest = useArchive('images', id)
  const pdfJobRequest = useArchive('ocrJob', id)
  const [pdfLoading, setPdfLoading] = useState(false)
  const [pdfError, setPdfError] = useState('')
  // Choosing a page from the grid below brings the viewer back into view.
  const viewerArea = useRef(null)
  const revealViewer = useRef(false)
  useEffect(() => {
    if (!revealViewer.current) return
    revealViewer.current = false
    viewerArea.current?.scrollIntoView({ block: 'start' })
  }, [route.image])
  const backHref = href({ ...route, view: 'browse', id: '', image: '' })
  const record = documentRequest.data
  if (!record) return <div className={styles.empty}><a href={backHref}>← Back to results</a><RequestState request={documentRequest} /></div>

  const pages = pagesRequest.data ? orderPages(pagesRequest.data) : null
  const chosen = pages ? pages.findIndex(page => String(page.id) === route.image) : -1
  // Arriving from a search without a chosen page opens the first page whose text matches it.
  const index = !pages ? -1 : chosen >= 0 ? chosen : Math.max(0, firstMatchingPage(pages, route.q))
  const selected = pages?.[index]
  const locations = record.locations ?? []
  // The job status gives an early availability hint; the download endpoint still
  // handles 404 if another edit invalidates the PDF before the user clicks.
  const pdfReady = pdfJobRequest.data?.status === 'done'
  function showPage(page) { if (page) window.location.hash = href({ ...route, image: page.id }) }
  async function downloadPdf() {
    setPdfLoading(true)
    setPdfError('')
    let fileUrl
    try {
      // A temporary blob URL lets the browser download bytes fetched with a bearer token.
      const pdf = await documentsApi.searchablePdf(record.id)
      fileUrl = URL.createObjectURL(pdf)
      const link = document.createElement('a')
      link.href = fileUrl
      link.download = `document-${record.id}-searchable.pdf`
      document.body.append(link)
      link.click()
      link.remove()
    } catch (error) {
      setPdfError(error.status === 404 ? 'The searchable PDF is not ready yet. Try again after OCR finishes.' : error.message)
    } finally {
      if (fileUrl) window.setTimeout(() => URL.revokeObjectURL(fileUrl), 1000)
      setPdfLoading(false)
    }
  }
  const facts = [
    ['Archival file', record.reference],
    ['Authors', record.authors.join(', ')],
    ['Date range', formatYears(record)],
    ['Subjects', record.subjects.join(', ')],
  ]

  return <div className={styles.document}>
    <nav className={styles.breadcrumb} aria-label="Breadcrumb"><ol>
      <li><a href={href({ view: 'browse' })}>Archival files</a></li>
      <li>{selected ? <a href={href({ view: 'document', id: record.id })}>{record.reference}</a> : <span aria-current="page">{record.reference}</span>}</li>
      {selected && <li><span aria-current="page">{selected.filename}</span></li>}
    </ol></nav>
    <header className={styles.detailHeader}>
      <div>
        <h1>{selected?.filename ?? record.reference}</h1>
        {selected && <p className={styles.detailSubtitle}>{pageSubtitle(selected, record.reference)}</p>}
      </div>
      <div className={styles.detailActions}>
        <a className={`${styles.outlineButton} ${styles.compactOutlineButton}`} href={backHref}><span aria-hidden="true">← </span><span>Back to<br />results</span></a>
        <EditFileLink id={record.id} reference={record.reference} variant="detail" />
        <div className={styles.pdfDownloadGroup}>
          <button type="button" className={styles.outlineButton} onClick={downloadPdf} disabled={pdfLoading || !pdfReady}>
            {pdfLoading ? 'Preparing PDF…' : '↓ Download searchable PDF'}
          </button>
          {!pdfReady && <p className={styles.pdfStatus} role="status">{pdfJobRequest.loading ? 'Checking PDF availability…' : pdfJobRequest.error ? 'PDF availability could not be checked.' : 'Searchable PDF not ready yet.'}
            {!pdfJobRequest.loading && <button type="button" onClick={pdfJobRequest.retry}>Check again</button>}
          </p>}
          {pdfError && <p className={styles.pdfStatus} role="alert">{pdfError}</p>}
        </div>
      </div>
    </header>

    <div className={styles.detailLayout} ref={viewerArea}>
      {selected
        ? <ScanViewer src={pageImageUrl(record.id, selected.id)}
          alt={`${selected.filename}, ${pageSubtitle(selected, record.reference)}`}
          pager={{ index, total: pages.length, onPrevious: () => showPage(pages[index - 1]), onNext: () => showPage(pages[index + 1]) }} />
        : <section className={styles.viewerEmpty} aria-label="Scanned page viewer">
          <RequestState request={pagesRequest} />
          {pages && <p role="status">No scanned pages have been added to this document yet.</p>}
        </section>}

      <aside className={styles.detailCard}>
        <h2>About this page</h2>
        <dl className={styles.cardFacts}>{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || 'Not recorded'}</dd></div>)}</dl>
        {locations.length > 0 && <PlacesOfFile locations={locations} />}
        {record.summary && <section className={styles.summary} aria-labelledby="summary-heading">
          <h2 id="summary-heading">Summary of {record.reference}</h2>
          <p className={styles.caption}>Generated automatically. Compare with the scans.</p>
          <p className={styles.dropCap}>{record.summary}</p>
        </section>}
        {selected && <>
          <details key={selected.id} className={styles.extracted} open={Boolean(route.q)}>
            <summary>Show extracted text of this page</summary>
            <p className={styles.caption}>Machine recognition can contain errors. Compare extracted text with the scan.</p>
            <div className={styles.transcription}>
              {selected.ocr_text
                ? <Highlight text={selected.ocr_text} query={route.q} />
                : <p role="status">No extracted text is available for this page yet.</p>}
            </div>
          </details>
          <p className={styles.caption}>Opens automatically, highlighted, when you arrive from a search.</p>
        </>}
      </aside>
    </div>

    {pages?.length > 0 && <section className={styles.pagesSection} aria-labelledby="document-pages-heading">
      <h2 id="document-pages-heading">All pages <small>{pages.length}</small></h2>
      <ol className={styles.pageThumbs}>{pages.map(page => <li key={page.id}>
        <a href={href({ ...route, image: page.id })} aria-current={page.id === selected.id ? 'page' : undefined}
          onClick={() => { revealViewer.current = true }}>
          <Thumbnail className={styles.pageThumb} src={page.thumbnail_url} alt={`Page ${pageLabel(page)} of ${record.reference}`} />
          <span>{pageLabel(page)}</span>
        </a>
      </li>)}</ol>
    </section>}
  </div>
}
const NAV_ITEMS = [['home', 'Home'], ['browse', 'Browse archive'], ['locations', 'Places'], ['map', 'Map'], ['upload', 'Add documents']]
// One rule that travels between tabs, rather than a separate rule per tab.
function Nav({ view }) {
  const ref = useRef(null)
  // The rule follows the pointer, and returns to the current tab when it leaves.
  const place = useCallback(target => {
    const nav = ref.current
    if (!nav) return
    const item = target || nav.querySelector('[aria-current]')
    if (!item) return nav.style.setProperty('--ind-opacity', '0')
    const { paddingLeft, paddingRight } = getComputedStyle(item)
    nav.style.setProperty('--ind-left', `${item.offsetLeft + parseFloat(paddingLeft)}px`)
    nav.style.setProperty('--ind-width', `${item.offsetWidth - parseFloat(paddingLeft) - parseFloat(paddingRight)}px`)
    nav.style.setProperty('--ind-opacity', '1')
  }, [])
  useLayoutEffect(() => {
    const reset = () => place()
    reset()
    // Webfonts land after first paint and change label widths.
    document.fonts?.ready.then(reset).catch(() => {})
    window.addEventListener('resize', reset)
    return () => window.removeEventListener('resize', reset)
  }, [view, place])
  return <nav ref={ref} className={styles.nav} aria-label="Main navigation" onMouseLeave={() => place()}>
    {NAV_ITEMS.map(([key, label]) => <a key={key} href={href({ view: key })}
      onMouseEnter={event => place(event.currentTarget)}
      onFocus={event => place(event.currentTarget)}
      onBlur={() => place()}
      aria-current={key === view ? 'page' : undefined}>{label}</a>)}
    <span className={styles.navIndicator} aria-hidden="true" />
  </nav>
}
// The map view itself is a separate ticket; it needs the locations API (L1/L2).
function MapPlaceholder() {
  return <section className={styles.pageHeading}>
    <p className={styles.eyebrow}>EXPLORE BY PLACE</p>
    <h1>Map of places</h1>
    <p>Where the documents in the archive were written. This view is not built yet.</p>
  </section>
}
export default function App() {
  const [route, setRoute] = useState(readRoute)
  const shown = useRef(route)
  useEffect(() => {
    const handle = () => {
      const next = readRoute()
      // A new page starts at the top; turning pages within a document keeps the reader's place.
      if (next.view !== shown.current.view || next.id !== shown.current.id) window.scrollTo(0, 0)
      shown.current = next
      setRoute(next)
    }
    window.addEventListener('hashchange', handle)
    return () => window.removeEventListener('hashchange', handle)
  }, [])
  useEffect(() => { document.title = `${route.view === 'document' ? 'Document viewer · ' : route.view === 'browse' ? 'Browse archive · ' : route.view === 'location' || route.view === 'locations' ? 'Places · ' : route.view === 'map' ? 'Map · ' : route.view === 'upload' ? 'Add documents · ' : route.view === 'edit' ? 'Edit files · ' : ''}Trans-Atlantic Slave Trade | A Digital Archive` }, [route.view])
  const view = route.view || 'home'
  return <><a className={styles.skipLink} href="#main-content" onClick={event => { event.preventDefault(); document.getElementById('main-content').focus() }}>Skip to content</a><header className={styles.header}><a className={styles.brand} href={href({ view: 'home' })}><span className={styles.brandMark} aria-hidden="true">DA</span><span>Trans-Atlantic Slave Trade<small>A Digital Archive</small></span></a><span className={styles.headerNote}>A collection for research<br />and historical inquiry</span></header><Nav view={view === 'location' ? 'locations' : view} /><main id="main-content" tabIndex={-1}>{view === 'home' ? <Home route={route} /> : view === 'browse' ? <Browse route={route} key={window.location.hash} /> : view === 'document' ? <Document route={route} key={route.id} /> : view === 'location' ? <LocationPage id={route.id} key={route.id || 'missing'} /> : view === 'locations' ? <LocationsList /> : view === 'map' ? <MapPlaceholder /> : view === 'upload' ? <UploadPages route={route} key={route.id} /> : view === 'edit' ? <EditFiles route={route} key={route.id || 'list'} /> : <div className={styles.empty}><h1>Page not found</h1><a href={href({ view: 'home' })}>Return home</a></div>}</main><footer className={styles.footer}><strong>Trans-Atlantic Slave Trade</strong><p>CS 440 · Professor Traut & project team</p></footer></>
}
