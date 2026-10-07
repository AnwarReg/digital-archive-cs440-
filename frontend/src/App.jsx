import { useEffect, useState } from 'react'
import { useArchive } from './hooks/useArchive'
import ScanViewer from './components/ScanViewer'
import styles from './App.module.css'

const PAGE_SIZE = 6

function RequestState({ request }) {
  if (request.loading) return <p role="status">Loading archive…</p>
  if (request.error) return <div role="alert"><p>{request.error.message}</p><button onClick={request.retry}>Try again</button></div>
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
    <button type="submit">Search archive <span aria-hidden="true">→</span></button>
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
    <section className={styles.hero}><div className={styles.heroCopy}><p className={styles.eyebrow}>DOCUMENTS · PLACES · HISTORIES</p><h1>Read the records.<br />Explore the history.</h1><p>A digital archive for researching the trans-Atlantic slave trade and colonial history through documents, handwritten records, and the places connected to them.</p><Search route={route} large /><p className={styles.hint}>Search across archival metadata and extracted handwritten text.</p></div><div className={styles.heroArt} aria-hidden="true"><span>TRANS-ATLANTIC SLAVE TRADE · A DIGITAL ARCHIVE</span></div></section>
    <div className={styles.homeBody}><aside><p className={styles.eyebrow}>BEGIN YOUR RESEARCH</p><h2>Paths into the archive</h2><p>Start with a place or subject, or browse the documents.</p><SuggestedPaths /></aside><section><div className={styles.sectionHeading}><div><p className={styles.eyebrow}>EXPLORE THE COLLECTION</p><h2>Documents</h2></div><a href={href({ view: 'browse' })}>Browse all documents →</a></div><DocumentList paginated={false} /></section></div>
    <section className={styles.contextBand}><p className={styles.eyebrow}>CONTEXT MATTERS</p><h2>Records of the past. Read with care.</h2><p>Archival records reflect the perspectives and power structures of their creators. This project places the scan alongside its extracted text, supporting careful reading and comparison with the source.</p><a href={href({ view: 'guide' })}>Research guide →</a></section>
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
function ResearchGuide() {
  return <article className={styles.information}>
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
}
export default function App() {
  const [route, setRoute] = useState(readRoute)
  useEffect(() => { const handle = () => { setRoute(readRoute()); window.scrollTo(0, 0) }; window.addEventListener('hashchange', handle); return () => window.removeEventListener('hashchange', handle) }, [])
  useEffect(() => { document.title = `${route.view === 'document' ? 'Document viewer · ' : route.view === 'browse' ? 'Browse archive · ' : ['guide', 'about', 'history'].includes(route.view) ? 'Research guide · ' : ''}Trans-Atlantic Slave Trade | A Digital Archive` }, [route.view])
  const view = route.view || 'home'
  return <><a className={styles.skipLink} href="#main-content" onClick={event => { event.preventDefault(); document.getElementById('main-content').focus() }}>Skip to content</a><header className={styles.header}><a className={styles.brand} href={href({ view: 'home' })}><span className={styles.brandMark} aria-hidden="true">DA</span><span>Trans-Atlantic Slave Trade<small>A Digital Archive</small></span></a><span className={styles.headerNote}>A collection for research<br />and historical inquiry</span></header><nav className={styles.nav} aria-label="Main navigation">{[['home', 'Home'], ['browse', 'Browse archive'], ['guide', 'Research guide']].map(([key, label]) => <a key={key} href={href({ view: key })} aria-current={view === key || key === 'browse' && view === 'document' ? 'page' : undefined}>{label}</a>)}</nav><main id="main-content" tabIndex={-1}>{view === 'home' ? <Home route={route} /> : view === 'browse' ? <Browse route={route} key={window.location.hash} /> : view === 'document' ? <Document route={route} key={route.id} /> : view === 'guide' || view === 'about' || view === 'history' ? <ResearchGuide /> : <div className={styles.empty}><h1>Page not found</h1><a href={href({ view: 'home' })}>Return home</a></div>}</main><footer className={styles.footer}><div><strong>Trans-Atlantic Slave Trade</strong><p>A Digital Archive</p></div><p>CS 440 · Professor Traut & project team<br /><span>September 2026</span></p><a href={href({ view: 'guide' })}>Research guide ↗</a></footer></>
}
