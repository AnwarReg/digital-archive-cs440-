import { useCallback, useEffect, useState } from 'react'
import ProtectedImage from './components/ProtectedImage'
import { useArchive } from './hooks/useArchive'

const PAGE_SIZE = 6
const emptyFilters = { author: '', location: '', subject: '', file: '', from: '', to: '' }
import ScanViewer from './components/ScanViewer'
import styles from './App.module.css'

function RequestState({ request }) {
  if (request.loading) return <p role="status">Loading archive…</p>
  if (request.error) return <div role="alert"><p>{request.error.message}</p><button onClick={request.retry}>Try again</button></div>
  return null
}
function FileCards({ page = 1 }) {
  const request = useArchive('listDocuments', { page, page_size: PAGE_SIZE })
  if (!request.data) return <RequestState request={request} />
  const result = request.data
  return <>
    {!result.total && <p>No archival files available.</p>}
    <div className={styles.fileGrid}>{result.items.map(file => <a className={styles.fileCard} href={href({ view: 'browse', file: file.id })} key={file.id}>
      <div className={styles.fileImage}><Thumbnail page={file} /><span>{file.pageCount} PAGES</span></div>
      <div className={styles.fileCopy}><span className={styles.eyebrow}>{file.years}</span><h3>{file.reference} ↗</h3>{file.name && <strong>{file.name}</strong>}{file.description && <p>{file.description}</p>}</div>
    </a>)}</div>
    {result.pageCount > 1 && <nav className={styles.pagination} aria-label="Archival file pages">
      <button disabled={result.page <= 1} onClick={() => { window.location.hash = href({ view: 'files', page: result.page - 1 }) }}>← Previous</button>
      <span>Page {result.page} of {result.pageCount}</span>
      <button disabled={result.page >= result.pageCount} onClick={() => { window.location.hash = href({ view: 'files', page: result.page + 1 }) }}>Next →</button>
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
function Thumbnail({ page }) {
  const [failed, setFailed] = useState(false)
  const handleError = useCallback(() => setFailed(true), [])
  return failed || !page.thumbnail ? <div className={styles.thumbnail}>Image unavailable</div> : <ProtectedImage className={styles.thumbnail} loading="lazy" src={page.thumbnail} alt={`Thumbnail: ${page.reference}`} onError={handleError} />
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
    <div className={styles.homeBody}><aside><p className={styles.eyebrow}>BEGIN YOUR RESEARCH</p><h2>Paths into the archive</h2><p>Start with a place or subject, or browse an archival file.</p><SuggestedPaths /></aside><section><div className={styles.sectionHeading}><div><p className={styles.eyebrow}>EXPLORE THE COLLECTION</p><h2>Archival files</h2></div><a href={href({ view: 'browse' })}>Browse all pages →</a></div><FileCards /></section></div>
    <section className={styles.contextBand}><p className={styles.eyebrow}>CONTEXT MATTERS</p><h2>Records of the past. Read with care.</h2><p>Archival records reflect the perspectives and power structures of their creators. This project places the scan alongside its extracted text, supporting careful reading and comparison with the source.</p><a href={href({ view: 'guide' })}>Research guide →</a></section>
  </>
}
function Browse({ route }) {
  const resultsRequest = useArchive('search', { ...route, sort: route.sort || 'relevance', page_size: PAGE_SIZE })
  const filtersRequest = useArchive('getFilters', null)
  const result = resultsRequest.data
  const filterOptions = filtersRequest.data || {}
  const [filters, setFilters] = useState({ ...emptyFilters, ...route })
  const invalidRange = filters.from && filters.to && Number(filters.from) > Number(filters.to)
  function update(patch) { window.location.hash = href({ ...route, ...patch, view: 'browse' }) }
  return <><div className={styles.pageHeading}><p className={styles.eyebrow}>TRANS-ATLANTIC SLAVE TRADE · A DIGITAL ARCHIVE</p><h1>{route.q ? `Results for “${route.q}”` : 'Browse archival pages'}</h1><Search route={route} /></div><div className={styles.browseLayout}>
    <aside className={styles.filters}><h2>Refine your search</h2><RequestState request={filtersRequest} /><form onSubmit={event => { event.preventDefault(); if (!invalidRange) update({ ...Object.fromEntries(Object.keys(emptyFilters).map(key => [key, filters[key]])), page: 1 }) }}>
      {['file', 'author', 'location', 'subject'].map(key => <label key={key}>{key === 'file' ? 'Archival file' : key[0].toUpperCase() + key.slice(1)}<select disabled={!filtersRequest.data} value={filters[key]} onChange={event => setFilters({ ...filters, [key]: event.target.value })}><option value="">All {key === 'file' ? 'files' : `${key}s`}</option>{(filterOptions[key] || []).map(value => <option key={value}>{value}</option>)}</select></label>)}
      <fieldset><legend>Year range</legend><div className={styles.yearFields}><label>From<input type="number" min="1" max="9999" value={filters.from} onChange={event => setFilters({ ...filters, from: event.target.value })} /></label><label>To<input type="number" min="1" max="9999" value={filters.to} onChange={event => setFilters({ ...filters, to: event.target.value })} /></label></div></fieldset>
      {invalidRange && <p role="alert">The end year must be on or after the start year.</p>}<button className={styles.primary} disabled={Boolean(invalidRange)}>Apply filters</button><a className={styles.clearLink} href={href({ view: 'browse', q: route.q })}>Clear filters</a>
    </form><p className={styles.caption}>Search includes metadata and extracted text. Results identify individual pages.</p></aside>
    <section aria-label="Search results">{!result ? <RequestState request={resultsRequest} /> : <><div className={styles.resultsToolbar}><p><strong>{result.total}</strong> matching pages</p><label>Sort by <select value={route.sort || 'relevance'} onChange={event => update({ sort: event.target.value, page: 1 })}><option value="relevance">Relevance</option><option value="reference">Archive reference</option><option value="oldest">Year: oldest first</option><option value="newest">Year: newest first</option></select></label></div>
      <div className={styles.activeFilters}>{Object.keys(emptyFilters).filter(key => route[key]).map(key => <a key={key} href={href({ ...route, [key]: '', page: 1 })} aria-label={`Remove ${key} filter ${route[key]}`}>{key}: {route[key]} ×</a>)}</div>
      {!result.total ? <div className={styles.empty}><h2>No matching pages</h2><p>Try a broader search term or clear your filters.</p><a href={href({ view: 'browse' })}>Browse all pages →</a></div> : <><div className={styles.results}>{result.items.map(page => <article key={page.id} className={styles.result}><a tabIndex={-1} aria-hidden="true" href={href({ ...route, view: 'document', id: page.id })}><Thumbnail page={page} /></a><div><p className={styles.eyebrow}>{page.file} / BOOK / PAGE {page.position}</p><h2><a href={href({ ...route, view: 'document', id: page.id })}>{page.reference} <span aria-hidden="true">↗</span></a></h2><p>{page.description}</p><div className={styles.resultMeta}><span>{page.year_from}</span><span>{page.location}</span><span>{page.subjects.join(', ')}</span></div><p className={styles.snippet}>{page.snippet ? <Highlight text={page.snippet} query={route.q} /> : 'No text snippet available.'}</p></div></article>)}</div><nav className={styles.pagination} aria-label="Results pages"><button disabled={result.page <= 1} onClick={() => update({ page: result.page - 1 })}>← Previous</button><span>Page {result.page} of {result.pageCount} <small>({(result.page - 1) * PAGE_SIZE + 1}–{Math.min(result.page * PAGE_SIZE, result.total)} of {result.total})</small></span><button disabled={result.page >= result.pageCount} onClick={() => update({ page: result.page + 1 })}>Next →</button></nav></>}
    </>}</section></div></>
}
function Document({ route }) {
  const request = useArchive('getPage', route.id)
  const page = request.data
  if (!page) return <div className={styles.empty}><a href={href({ ...route, view: 'browse', id: '' })}>← Back to results</a><RequestState request={request} /></div>
  function changePage(id) { if (id != null) window.location.hash = href({ ...route, id }) }
  return <div className={styles.document}><a href={href({ ...route, view: 'browse', id: '' })}>← Back to results</a><div className={styles.documentHeading}><div><p className={styles.eyebrow}>{page.file} / BOOK / {page.reference}</p><h1>{page.reference}</h1></div><span>{page.year_from} · {page.location}</span></div><div className={styles.documentLayout}><ScanViewer page={page} key={page.id} /><aside className={styles.details}><section><p className={styles.eyebrow}>ABOUT THIS PAGE</p><h2>Archival record</h2><dl>{[['Archival file', page.file], ['Document / book', page.document], ['Page / image', page.reference], ['Authors', page.authors.join(', ')], ['Year', page.year_from], ['Location', page.location], ['Subjects', page.subjects.join(', ')]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? 'Not recorded'}</dd></div>)}</dl><p>{page.description}</p></section><section><div className={styles.sectionHeading}><h2>Extracted text</h2></div><p className={styles.caption}>Machine recognition can contain errors. Compare extracted text with the scan.</p>{route.q && <p className={styles.caption}>Highlighting: <strong>{route.q}</strong></p>}<div className={styles.transcription}>{page.text ? <Highlight text={page.text} query={route.q} /> : <p role="status">{page.transcriptionStatus === 'failed' ? 'Text extraction failed.' : page.transcriptionStatus === 'pending' ? 'Awaiting transcription.' : 'No extracted text available.'} You can still view this page and its metadata.</p>}</div></section></aside></div><nav className={styles.pagination} aria-label="Document pages"><button disabled={page.previousPageId == null} onClick={() => changePage(page.previousPageId)}>← Previous page</button><span>Page {page.position} / {page.pageCount}</span><button disabled={page.nextPageId == null} onClick={() => changePage(page.nextPageId)}>Next page →</button></nav></div>
}
function ArchivalFiles({ route }) {
  return <section className={styles.pageHeading}>
    <p className={styles.eyebrow}>BROWSE BY FILE</p>
    <h1>Archival files</h1>
    <p>Explore records in their archival context. Choose a file to browse its individual pages.</p>
    <FileCards key={route.page || 1} page={Number(route.page) || 1} />
  </section>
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
    <a href={href({ view: 'files' })}>Explore archival files →</a>
  </article>
}
export default function App() {
  const [route, setRoute] = useState(readRoute)
  useEffect(() => { const handle = () => { setRoute(readRoute()); window.scrollTo(0, 0) }; window.addEventListener('hashchange', handle); return () => window.removeEventListener('hashchange', handle) }, [])
  useEffect(() => { document.title = `${route.view === 'document' ? 'Document viewer · ' : route.view === 'browse' ? 'Browse archive · ' : route.view === 'files' ? 'Archival files · ' : ['guide', 'about', 'history'].includes(route.view) ? 'Research guide · ' : ''}Trans-Atlantic Slave Trade | A Digital Archive` }, [route.view])
  const view = route.view || 'home'
  return <><a className={styles.skipLink} href="#main-content" onClick={event => { event.preventDefault(); document.getElementById('main-content').focus() }}>Skip to content</a><header className={styles.header}><a className={styles.brand} href={href({ view: 'home' })}><span className={styles.brandMark} aria-hidden="true">DA</span><span>Trans-Atlantic Slave Trade<small>A Digital Archive</small></span></a><span className={styles.headerNote}>A collection for research<br />and historical inquiry</span></header><nav className={styles.nav} aria-label="Main navigation">{[['home', 'Home'], ['browse', 'Browse archive'], ['files', 'Archival files'], ['guide', 'Research guide']].map(([key, label]) => <a key={key} href={href({ view: key })} aria-current={view === key || key === 'browse' && view === 'document' ? 'page' : undefined}>{label}</a>)}</nav><main id="main-content" tabIndex={-1}>{view === 'home' ? <Home route={route} /> : view === 'browse' ? <Browse route={route} key={window.location.hash} /> : view === 'document' ? <Document route={route} key={route.id} /> : view === 'files' ? <ArchivalFiles route={route} /> : view === 'guide' || view === 'about' || view === 'history' ? <ResearchGuide /> : <div className={styles.empty}><h1>Page not found</h1><a href={href({ view: 'home' })}>Return home</a></div>}</main><footer className={styles.footer}><div><strong>Trans-Atlantic Slave Trade</strong><p>A Digital Archive</p></div><p>CS 440 · Professor Traut & project team<br /><span>September 2026</span></p><a href={href({ view: 'guide' })}>Research guide ↗</a></footer></>
}
