import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useArchive } from './hooks/useArchive'
import ScanViewer from './components/ScanViewer'
import ProtectedImage from './components/ProtectedImage'
import UploadPages from './components/UploadPages'
import EditFiles from './components/EditFiles'
import { locationsApi } from './services/locationsApi'
import { documentsApi } from './services/documentsApi'
import { firstMatchingPage, orderPages, pageImageUrl, pageLabel, pageSubtitle } from './services/documentPages'
import styles from './App.module.css'

const PAGE_SIZE = 6
const emptyFilters = { authors: '', subjects: '', location_id: '', year_from: '', year_to: '' }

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
function DocumentCard({ document, query = '' }) {
  const years = formatYears(document)
  return <article className={styles.documentCard}>
    {years && <p className={styles.eyebrow}><Highlight text={years} query={query} /></p>}
    <h3><a href={href({ view: 'document', id: document.id })}><Highlight text={document.reference} query={query} /></a></h3>
    {document.authors.length > 0 && <strong><Highlight text={document.authors.join(', ')} query={query} /></strong>}
    {document.subjects.length > 0 && <p className={styles.subjects}><Highlight text={document.subjects.join(' · ')} query={query} /></p>}
    {document.summary && <p>{document.summary}</p>}
    {query && document.match_source === 'metadata' && <p className={styles.matchLine}>
      Search match{document.metadata_match?.field && document.metadata_match.field !== 'Metadata' ? ` · ${document.metadata_match.field}` : ''}: <Highlight text={document.metadata_match?.value || document.snippet || ''} query={query} />
    </p>}
    {query && document.match_source === 'ocr' && document.snippet && <p className={styles.matchLine}>
      OCR text: <Highlight text={document.snippet} query={query} />
    </p>}
  </article>
}
function DocumentList({ page = 1, q = '', paginated = true }) {
  const request = useArchive('list', { page, page_size: PAGE_SIZE, q })
  if (!request.data) return <RequestState request={request} />
  const { items, total, page: current, page_size: size } = request.data
  const pageCount = Math.max(1, Math.ceil(total / (size || PAGE_SIZE)))
  function go(next) { window.location.hash = href({ view: 'browse', q, page: next }) }
  if (!total) return <div className={styles.empty}>
    <h2>No documents found</h2>
    <p>{q ? 'No documents match this search. Try a broader term.' : 'Documents will appear here once they are added to the archive.'}</p>
  </div>
  return <>
    <div className={styles.documentGrid}>{items.map(document => <DocumentCard document={document} query={q} key={document.id} />)}</div>
    {paginated && pageCount > 1 && <nav className={styles.pagination} aria-label="Document pages">
      <button disabled={current <= 1} onClick={() => go(current - 1)}>← Previous</button>
      <span>Page {current} of {pageCount} <small>({items.length} of {total} documents)</small></span>
      <button disabled={current >= pageCount} onClick={() => go(current + 1)}>Next →</button>
    </nav>}
  </>
}
function readRoute() { return Object.fromEntries(new URLSearchParams(window.location.hash.slice(1))) }
function href(params) { return `#${new URLSearchParams(Object.entries(params).filter(([, value]) => value !== '' && value != null))}` }
function Highlight({ text, query }) {
  if (!query?.trim()) return text
  const term = query.trim(); const index = text.toLowerCase().indexOf(term.toLowerCase())
  if (index < 0) return text
  return <>{text.slice(0, index)}<mark>{text.slice(index, index + term.length)}</mark><Highlight text={text.slice(index + term.length)} query={term} /></>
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
    <section className={styles.hero}>
      <p className={styles.heroEyebrow}>Search the archive</p>
      <h1>Read the records.<br />Explore the history.</h1>
      {/* Placeholder intro and overview — to be replaced with the client's own words. */}
      <p className={styles.heroLead}>A digital archive for researching the trans-Atlantic slave trade and colonial history through documents, handwritten records, and the places connected to them.</p>
      <div className={styles.searchPanel}>
        <Search route={route} large />
      </div>
    </section>
    <div className={styles.homeBody}><aside><p className={styles.eyebrow}>BEGIN YOUR RESEARCH</p><h2>Paths into the archive</h2><p>Search across document metadata and transcribed text, then narrow results by author, subject, location, or year.</p></aside><section><div className={styles.sectionHeading}><div><p className={styles.eyebrow}>EXPLORE THE COLLECTION</p><h2>Documents</h2></div><a href={href({ view: 'browse' })}>Browse all documents →</a></div><DocumentList paginated={false} /></section></div>
    <section className={styles.contextBand}><p className={styles.eyebrow}>CONTEXT MATTERS</p><h2>Whose account is this?</h2><p>Archival records reflect the perspectives and power structures of their creators. This project places the scan alongside its extracted text, supporting careful reading and comparison with the source.</p><a href={href({ view: 'guide' })}>Research guide →</a></section>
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
  const [locationDraft, setLocationDraft] = useState(null)
  const [locationsError, setLocationsError] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    locationsApi.list({ signal: controller.signal }).then(setLocations).catch(error => {
      if (!controller.signal.aborted) setLocationsError(error)
    })
    return () => controller.abort()
  }, [])
  const routedLocation = locations.find(location => String(location.id) === String(route.location_id))
  const locationName = locationDraft ?? routedLocation?.name ?? ''
  const matchingLocation = (filterOptions?.locations || []).find(option => {
    const location = locations.find(item => item.id === option.id)
    return [option.name, location?.modern_name].filter(Boolean)
      .some(name => name.trim().toLowerCase() === locationName.trim().toLowerCase())
  })
  const invalidLocation = locationName.trim() && !matchingLocation
  const invalidRange = filters.year_from && filters.year_to && Number(filters.year_from) > Number(filters.year_to)
  function update(patch) { window.location.hash = href({ ...route, ...patch, view: 'browse' }) }
  const openDocument = id => href({ ...route, view: 'document', id, image: '' })

  return <>
    <div className={styles.pageHeading}>
      <p className={styles.eyebrow}>TRANS-ATLANTIC SLAVE TRADE · A DIGITAL ARCHIVE</p>
      <h1>{route.q ? `Results for “${route.q}”` : 'Browse documents'}</h1>
      <Search route={route} />
    </div>
    <div className={styles.browseLayout}>
      <aside className={styles.filters}>
        <h2>Refine your search</h2>
        <form onSubmit={event => {
          event.preventDefault()
          if (!invalidRange && !invalidLocation) update({
            ...Object.fromEntries(Object.keys(emptyFilters).map(key => [key, filters[key]])), page: 1,
          })
        }}>
          {filterOptionsRequest.error && <RequestState request={filterOptionsRequest} />}
          {[
            ['authors', 'Author'], ['subjects', 'Subject'],
          ].map(([key, label]) => <label key={key}>{label}
            <input type="text" list={`${key}-filter-options`} value={filters[key]} onChange={event => setFilters({ ...filters, [key]: event.target.value })} />
            <datalist id={`${key}-filter-options`}>
              {(filterOptions?.[key] || []).map(value => <option key={value} value={value} />)}
            </datalist>
          </label>)}
          <label>Location<input type="text" list="location-options" autoComplete="off" value={locationName} onChange={event => {
            const value = event.target.value
            setLocationDraft(value)
            const selected = locations.find(location =>
              [location.name, location.modern_name].filter(Boolean)
                .some(name => name.trim().toLowerCase() === value.trim().toLowerCase()),
            )
            setFilters(current => ({ ...current, location_id: selected ? String(selected.id) : '' }))
          }} /></label>
          <datalist id="location-options">{(filterOptions?.locations || []).flatMap(option => {
            const location = locations.find(item => item.id === option.id)
            return [
            <option key={`${option.id}-original`} value={option.name} label={location?.modern_name ? `Historical name · modern: ${location.modern_name}` : 'Historical name'} />,
            ...(location?.modern_name && location.modern_name.toLowerCase() !== option.name.toLowerCase()
              ? [<option key={`${option.id}-modern`} value={location.modern_name} label={`Modern name · historical: ${option.name}`} />]
              : []),
          ]})}</datalist>
          <fieldset><legend>Year range</legend><div className={styles.yearFields}>
            <label>From<input type="number" min="1" max="9999" value={filters.year_from} onChange={event => setFilters({ ...filters, year_from: event.target.value })} /></label>
            <label>To<input type="number" min="1" max="9999" value={filters.year_to} onChange={event => setFilters({ ...filters, year_to: event.target.value })} /></label>
          </div></fieldset>
          {invalidRange && <p role="alert">The end year must be on or after the start year.</p>}
          {invalidLocation && <p role="alert">Choose a listed original or modern location name.</p>}
          {locationsError && <p role="alert">Location names could not be loaded. Retry the page to use this filter.</p>}
          <button className={styles.primary} disabled={Boolean(invalidRange || invalidLocation)}>Apply filters</button>
          <a className={styles.clearLink} href={href({ view: 'browse', q: route.q })}>Clear filters</a>
        </form>
        <p className={styles.caption}>Search looks in OCR text and document metadata. Use author, subject, location, and year to narrow results.</p>
      </aside>
      <section aria-label="Search results">
        {!result ? <RequestState request={resultsRequest} /> : <>
          <div className={styles.resultsToolbar}>
            <p><strong>{result.total}</strong> matching documents</p>
            <label>Sort by <select value={route.sort || defaultSort} onChange={event => update({ sort: event.target.value, page: 1 })}>
              {route.q && <option value="relevance">Best match</option>}
              <option value="reference">Archive reference</option>
              <option value="year_from">Year: oldest first</option>
              <option value="created_at">Recently added</option>
            </select></label>
          </div>
          <div className={styles.activeFilters}>{Object.keys(emptyFilters).filter(key => route[key]).map(key => {
            const label = key === 'location_id' ? 'Location' : key[0].toUpperCase() + key.slice(1)
            const value = key === 'location_id'
              ? locations.find(location => String(location.id) === String(route[key]))?.name || route[key]
              : route[key]
            return <a key={key} href={href({ ...route, [key]: '', page: 1 })} aria-label={`Remove ${label} filter ${value}`}>{label}: {value} ×</a>
          })}</div>
          {!result.total ? <div className={styles.empty}>
            <h2>No matching documents</h2><p>Try broader terms or clear some filters.</p>
            <a href={href({ view: 'browse' })}>Clear search →</a>
          </div> : <>
            <div className={styles.results}>{result.items.map(document => <article key={document.id} className={styles.result}>
              <a href={openDocument(document.id)} tabIndex={-1} aria-hidden="true">
                <Thumbnail src={document.thumbnail_url} alt={`Thumbnail: ${document.reference}`} />
              </a>
              <div>
                <p className={styles.eyebrow}>DOCUMENT · {document.page_count} PAGES</p>
                <h2><a href={openDocument(document.id)}><Highlight text={document.reference} query={route.q} /></a></h2>
                <div className={styles.resultMeta}>
                  <span>Authors: <Highlight text={document.authors.join(', ') || 'Not recorded'} query={route.q} /></span>
                  <span>Subject: <Highlight text={document.subjects.join(', ') || 'Not recorded'} query={route.q} /></span>
                  <span>Year: <Highlight text={document.year_from == null ? document.year_to == null ? 'Not recorded' : String(document.year_to) : document.year_to == null || document.year_to === document.year_from ? String(document.year_from) : `${document.year_from}–${document.year_to}`} query={route.q} /></span>
                  <span>Locations: <Highlight text={document.locations.join(', ') || 'Not recorded'} query={route.q} /></span>
                  <span>Pages: {document.page_count}</span><span>OCR: {document.ocr_status || 'not started'}</span>
                </div>
                {document.summary && <p>{document.summary}</p>}
                {route.q && <div className={styles.searchMatch}>
                  {document.match_source === 'metadata'
                    ? <p>Search match{document.metadata_match?.field && document.metadata_match.field !== 'Metadata' ? ` · ${document.metadata_match.field}` : ''}: <Highlight text={document.metadata_match?.value || document.snippet || ''} query={route.q} /></p>
                    : <p>OCR text: {document.snippet ? <Highlight text={document.snippet} query={route.q} /> : 'No matching passage available.'}</p>}
                </div>}
              </div>
            </article>)}</div>
            <nav className={styles.pagination} aria-label="Results pages">
              <button disabled={result.page <= 1} onClick={() => update({ page: result.page - 1 })}>← Previous</button>
              <span>Page {result.page} of {Math.ceil(result.total / result.page_size)}</span>
              <button disabled={(result.page * result.page_size) >= result.total} onClick={() => update({ page: result.page + 1 })}>Next →</button>
            </nav>
          </>}
        </>}
      </section>
    </div>
  </>
}
const PinIcon = () => <svg className={styles.pin} viewBox="0 0 12 16" aria-hidden="true"><path d="M6 0a6 6 0 0 0-6 6c0 4.5 6 10 6 10s6-5.5 6-10a6 6 0 0 0-6-6Zm0 8.5A2.5 2.5 0 1 1 6 3.5a2.5 2.5 0 0 1 0 5Z" /></svg>
// Linked places as chips; hovering or focusing one shows its card (SRS Figure 4). Details come from
// the locations list; the map in the card is a placeholder until the Map view exists.
function PlacesOfFile({ locations }) {
  const [details, setDetails] = useState({})
  useEffect(() => {
    const controller = new AbortController()
    locationsApi.list({ signal: controller.signal })
      .then(all => setDetails(Object.fromEntries(all.map(location => [location.id, location]))))
      .catch(() => {})
    return () => controller.abort()
  }, [])
  return <section className={styles.places} aria-labelledby="places-heading">
    <h3 id="places-heading" className={styles.cardLabel}>Places of this file</h3>
    <ul>{locations.map(location => {
      const place = details[location.id]
      const meta = [place?.kind, place?.region, place?.modern_name && `today ${place.modern_name}`].filter(Boolean).join(' · ')
      return <li key={location.id} className={styles.place}>
        <a className={styles.placeChip} href={href({ view: 'map', location_id: location.id })} aria-describedby={`place-card-${location.id}`}>
          <PinIcon />{location.name}
        </a>
        <div className={styles.placeCard} id={`place-card-${location.id}`} role="tooltip">
          <strong>{location.name}</strong>
          {meta && <span>{meta}</span>}
          <div className={styles.placeMap} aria-hidden="true"><PinIcon /><small>Map preview arrives with the Map view</small></div>
          <a href={href({ view: 'map', location_id: location.id })} tabIndex={-1}>Open location →</a>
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
        <a className={styles.outlineButton} href={backHref}>← Back to results</a>
        <button type="button" className={styles.outlineButton} onClick={downloadPdf} disabled={pdfLoading || !pdfReady}>
          {pdfLoading ? 'Preparing PDF…' : '↓ Download searchable PDF'}
        </button>
        {!pdfReady && <p role="status">{pdfJobRequest.loading ? 'Checking PDF availability…' : pdfJobRequest.error ? 'PDF availability could not be checked.' : 'Searchable PDF not ready yet.'}
          {!pdfJobRequest.loading && <button type="button" onClick={pdfJobRequest.retry}>Check again</button>}
        </p>}
        {pdfError && <p role="alert">{pdfError}</p>}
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
const NAV_ITEMS = [['home', 'Home'], ['browse', 'Browse archive'], ['map', 'Map'], ['upload', 'Add documents'], ['edit', 'Edit files'], ['guide', 'Research guide']]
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
function ResearchGuide() {
  return <div className={styles.guideLayout}>
    <article className={styles.information}>
      <p className={styles.eyebrow}>USING THE COLLECTION</p><h1>Research guide</h1>
      <p className={styles.lead}>Find a record, follow it to the page, and read it in context.</p>
      <h2>Search across records and text</h2>
      <p>Enter a place, subject, archive reference, or phrase. Search covers both descriptive metadata and available extracted text. Try alternate spellings when a term returns no results.</p>
      <h2>Narrow your results</h2><p>Use the author, subject, location, and year filters, then apply them to refine your search. You can clear individual filters to broaden your results.</p>
      <h2>Read results in context</h2><p>Each result shows the document metadata and identifies where your search term matched. Compare extracted text with the original scan before relying on a transcription.</p>
      <p>Machine recognition can misread handwriting or omit words, so check the source image when one is available.</p>
      <h2>Keep the archival context</h2><p>Note the document reference and metadata when recording your findings. Search terms remain highlighted in the matching metadata or OCR passage.</p>
      <h2>Read historical sources critically</h2><p>These records reflect the perspectives and power structures of their creators. Consider who produced each record, its purpose, and whose experiences are absent from its account.</p>
      <a href={href({ view: 'browse' })}>Browse the documents →</a>
    </article>
  </div>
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
  useEffect(() => { document.title = `${route.view === 'document' ? 'Document viewer · ' : route.view === 'browse' ? 'Browse archive · ' : route.view === 'map' ? 'Map · ' : route.view === 'upload' ? 'Add documents · ' : route.view === 'edit' ? 'Edit files · ' : ['guide', 'about', 'history'].includes(route.view) ? 'Research guide · ' : ''}Trans-Atlantic Slave Trade | A Digital Archive` }, [route.view])
  const view = route.view || 'home'
  return <><a className={styles.skipLink} href="#main-content" onClick={event => { event.preventDefault(); document.getElementById('main-content').focus() }}>Skip to content</a><header className={styles.header}><a className={styles.brand} href={href({ view: 'home' })}><span className={styles.brandMark} aria-hidden="true">DA</span><span>Trans-Atlantic Slave Trade<small>A Digital Archive</small></span></a><span className={styles.headerNote}>A collection for research<br />and historical inquiry</span></header><Nav view={view} /><main id="main-content" tabIndex={-1}>{view === 'home' ? <Home route={route} /> : view === 'browse' ? <Browse route={route} key={window.location.hash} /> : view === 'document' ? <Document route={route} key={route.id} /> : view === 'map' ? <MapPlaceholder /> : view === 'upload' ? <UploadPages route={route} key={route.id} /> : view === 'edit' ? <EditFiles route={route} key={route.id || 'list'} /> : view === 'guide' || view === 'about' || view === 'history' ? <ResearchGuide /> : <div className={styles.empty}><h1>Page not found</h1><a href={href({ view: 'home' })}>Return home</a></div>}</main><footer className={styles.footer}><strong>Trans-Atlantic Slave Trade</strong><p>CS 440 · Professor Traut & project team</p><a href={href({ view: 'guide' })}>Research guide ↗</a></footer></>
}
