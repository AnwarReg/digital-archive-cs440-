import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useArchive } from './hooks/useArchive'
import ScanViewer from './components/ScanViewer'
import styles from './App.module.css'

const PAGE_SIZE = 6

function RequestState({ request }) {
  if (request.loading) return <p className={styles.notice} role="status">
    <span className={styles.noticeRule} aria-hidden="true" />Reading the archive…
  </p>
  if (request.error) return <div className={styles.notice} role="alert">
    <p className={styles.noticeTitle}>{request.error.status === 501 ? 'Not available yet' : 'The archive could not be reached'}</p>
    <p>{request.error.message}</p>
    <button onClick={request.retry}>Try again</button>
  </div>
  return null
}
// documents carry a year range, either end of which may be unrecorded.
function formatYears({ year_from: from, year_to: to }) {
  if (from == null && to == null) return null
  if (from == null) return `Until ${to}`
  if (to == null || to === from) return String(from)
  return `${from} – ${to}`
}
function DocumentCard({ document }) {
  const years = formatYears(document)
  return <a className={styles.documentCard} href={href({ view: 'document', id: document.id })}>
    {years && <p className={styles.eyebrow}>{years}</p>}
    <h3>{document.reference} <span aria-hidden="true">↗</span></h3>
    {document.authors.length > 0 && <strong>{document.authors.join(', ')}</strong>}
    {document.subjects.length > 0 && <p className={styles.subjects}>{document.subjects.join(' · ')}</p>}
  </a>
}
function DocumentList({ page = 1, q = '', paginated = true }) {
  const request = useArchive('listDocuments', { page, page_size: PAGE_SIZE, q })
  if (!request.data) return <RequestState request={request} />
  const { items, total, page: current, page_size: size } = request.data
  const pageCount = Math.max(1, Math.ceil(total / (size || PAGE_SIZE)))
  function go(next) { window.location.hash = href({ view: 'browse', q, page: next }) }
  if (!total) return <div className={styles.empty}>
    <h2>No documents found</h2>
    <p>{q ? 'No documents match this search. Try a broader term.' : 'Documents will appear here once they are added to the archive.'}</p>
  </div>
  return <>
    <div className={styles.documentGrid}>{items.map(document => <DocumentCard document={document} key={document.id} />)}</div>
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
const FILTER_FIELDS = [['author', 'Author'], ['location', 'Location'], ['subject', 'Subject']]
// Vertical rail, per the project sketch. The controls stay disabled until GET /filters
// serves real vocabularies and /documents accepts the matching query parameters.
function FilterRail({ route }) {
  const { data: options } = useArchive('getFilters', null)
  const [draft, setDraft] = useState({ author: '', location: '', subject: '', from: '', to: '', ...route })
  const invalidRange = draft.from && draft.to && Number(draft.from) > Number(draft.to)
  const ready = Boolean(options)
  function apply(event) {
    event.preventDefault()
    if (!invalidRange) window.location.hash = href({ ...route, ...draft, view: 'browse', page: 1 })
  }
  return <form className={styles.filterRail} onSubmit={apply}>
    <p className={styles.eyebrow}>NARROW BY</p>
    {!ready && <p className={styles.railNotice}>Filtering is not available yet — the archive’s filter API is still being built.</p>}
    {FILTER_FIELDS.map(([key, label]) => <label key={key}>{label}
      <select disabled={!ready} value={draft[key]} onChange={event => setDraft({ ...draft, [key]: event.target.value })}>
        <option value="">All {label.toLowerCase()}s</option>
        {(options?.[key] || []).map(value => <option key={value}>{value}</option>)}
      </select>
    </label>)}
    <fieldset><legend>Year range</legend><div className={styles.yearFields}>
      <label>From<input type="number" min="1" max="9999" disabled={!ready} value={draft.from} onChange={event => setDraft({ ...draft, from: event.target.value })} /></label>
      <label>To<input type="number" min="1" max="9999" disabled={!ready} value={draft.to} onChange={event => setDraft({ ...draft, to: event.target.value })} /></label>
    </div></fieldset>
    {invalidRange && <p role="alert">The end year must be on or after the start year.</p>}
    <button className={styles.primary} disabled={!ready || Boolean(invalidRange)}>Apply filters</button>
  </form>
}
function SuggestedPaths() {
  const { data } = useArchive('getFilters', null)
  const suggestions = ['location', 'subject'].flatMap(field =>
    [...new Set((data?.[field] || []).filter(value => value.trim()))]
      .slice(0, 2)
      .map(value => ({ field, value })),
  )
  if (!suggestions.length) return null
  return <div className={styles.suggested}>{suggestions.map(({ field, value }) =>
    <a key={`${field}:${value}`} href={href({ view: 'browse', [field]: value })} aria-label={`Browse ${field}: ${value}`}>
      {value}<span aria-hidden="true">↗</span>
    </a>,
  )}</div>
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
    <div className={styles.homeBody}><aside><p className={styles.eyebrow}>BEGIN YOUR RESEARCH</p><h2>Paths into the archive</h2><SuggestedPaths /><FilterRail route={route} /></aside><section><div className={styles.sectionHeading}><div><p className={styles.eyebrow}>EXPLORE THE COLLECTION</p><h2>Documents</h2></div><a href={href({ view: 'browse' })}>Browse all documents →</a></div><DocumentList paginated={false} /></section></div>
    <section className={styles.contextBand}><p className={styles.eyebrow}>CONTEXT MATTERS</p><h2>Whose account is this?</h2><p>Archival records reflect the perspectives and power structures of their creators. This project places the scan alongside its extracted text, supporting careful reading and comparison with the source.</p><a href={href({ view: 'guide' })}>Research guide →</a></section>
  </>
}
function Browse({ route }) {
  return <>
    <div className={styles.pageHeading}>
      <p className={styles.eyebrow}>TRANS-ATLANTIC SLAVE TRADE · A DIGITAL ARCHIVE</p>
      <h1>{route.q ? `Results for “${route.q}”` : 'Browse the archive'}</h1>
      <Search route={route} />
    </div>
    <section className={styles.browseBody} aria-label="Documents">
      <DocumentList page={Number(route.page) || 1} q={route.q || ''} />
    </section>
  </>
}
function Document({ route }) {
  const request = useArchive('getPage', route.id)
  const page = request.data
  if (!page) return <div className={styles.empty}><a href={href({ ...route, view: 'browse', id: '' })}>← Back to results</a><RequestState request={request} /></div>
  function changePage(id) { if (id != null) window.location.hash = href({ ...route, id }) }
  return <div className={styles.document}><a href={href({ ...route, view: 'browse', id: '' })}>← Back to results</a><div className={styles.documentHeading}><div><p className={styles.eyebrow}>{page.file} / BOOK / {page.reference}</p><h1>{page.reference}</h1></div><span>{page.year_from} · {page.location}</span></div><div className={styles.documentLayout}><ScanViewer page={page} key={page.id} /><aside className={styles.details}><section><p className={styles.eyebrow}>ABOUT THIS PAGE</p><h2>Archival record</h2><dl>{[['Archival file', page.file], ['Document / book', page.document], ['Page / image', page.reference], ['Authors', page.authors.join(', ')], ['Year', page.year_from], ['Location', page.location], ['Subjects', page.subjects.join(', ')]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? 'Not recorded'}</dd></div>)}</dl><p>{page.description}</p></section><section><div className={styles.sectionHeading}><h2>Extracted text</h2></div><p className={styles.caption}>Machine recognition can contain errors. Compare extracted text with the scan.</p>{route.q && <p className={styles.caption}>Highlighting: <strong>{route.q}</strong></p>}<div className={styles.transcription}>{page.text ? <Highlight text={page.text} query={route.q} /> : <p role="status">{page.transcriptionStatus === 'failed' ? 'Text extraction failed.' : page.transcriptionStatus === 'pending' ? 'Awaiting transcription.' : 'No extracted text available.'} You can still view this page and its metadata.</p>}</div></section></aside></div><nav className={styles.pagination} aria-label="Document pages"><button disabled={page.previousPageId == null} onClick={() => changePage(page.previousPageId)}>← Previous page</button><span>Page {page.position} / {page.pageCount}</span><button disabled={page.nextPageId == null} onClick={() => changePage(page.nextPageId)}>Next page →</button></nav></div>
}
const NAV_ITEMS = [['home', 'Home'], ['browse', 'Browse archive'], ['map', 'Map'], ['guide', 'Research guide']]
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
      aria-current={key === view || (key === 'browse' && view === 'document') ? 'page' : undefined}>{label}</a>)}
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
      <SuggestedPaths />
      <h2>Narrow your results</h2><p>Use the author, location, subject, archival file, and year filters, then select Apply filters. Clear individual filters to broaden your search. Each result identifies a page within its book and archival file.</p>
      <h2>Read the scan alongside the text</h2><p>Open a result to view its page image and metadata. Use the zoom controls to inspect handwriting, then drag or use arrow keys in the image panel to move around. Previous and Next stay within the same book.</p>
      <p>Search terms are highlighted in the extracted text. Machine recognition can misread handwriting or omit words, so check the scan before relying on a transcription. Pages awaiting transcription can still be found through their metadata.</p>
      <h2>Keep the archival context</h2><p>Note the archival file, book, and page reference when recording your findings. Use Back to results to return to your search with its filters and page position preserved.</p>
      <h2>Read historical sources critically</h2><p>These records reflect the perspectives and power structures of their creators. Consider who produced each record, its purpose, and whose experiences are absent from its account.</p>
      <a href={href({ view: 'browse' })}>Browse the documents →</a>
    </article>
  </div>
}
export default function App() {
  const [route, setRoute] = useState(readRoute)
  useEffect(() => { const handle = () => { setRoute(readRoute()); window.scrollTo(0, 0) }; window.addEventListener('hashchange', handle); return () => window.removeEventListener('hashchange', handle) }, [])
  useEffect(() => { document.title = `${route.view === 'document' ? 'Document viewer · ' : route.view === 'browse' ? 'Browse archive · ' : route.view === 'map' ? 'Map · ' : ['guide', 'about', 'history'].includes(route.view) ? 'Research guide · ' : ''}Trans-Atlantic Slave Trade | A Digital Archive` }, [route.view])
  const view = route.view || 'home'
  return <><a className={styles.skipLink} href="#main-content" onClick={event => { event.preventDefault(); document.getElementById('main-content').focus() }}>Skip to content</a><header className={styles.header}><a className={styles.brand} href={href({ view: 'home' })}><span className={styles.brandMark} aria-hidden="true">DA</span><span>Trans-Atlantic Slave Trade<small>A Digital Archive</small></span></a><span className={styles.headerNote}>A collection for research<br />and historical inquiry</span></header><Nav view={view} /><main id="main-content" tabIndex={-1}>{view === 'home' ? <Home route={route} /> : view === 'browse' ? <Browse route={route} key={window.location.hash} /> : view === 'document' ? <Document route={route} key={route.id} /> : view === 'map' ? <MapPlaceholder /> : view === 'guide' || view === 'about' || view === 'history' ? <ResearchGuide /> : <div className={styles.empty}><h1>Page not found</h1><a href={href({ view: 'home' })}>Return home</a></div>}</main><footer className={styles.footer}><strong>Trans-Atlantic Slave Trade</strong><p>CS 440 · Professor Traut & project team</p><a href={href({ view: 'guide' })}>Research guide ↗</a></footer></>
}
