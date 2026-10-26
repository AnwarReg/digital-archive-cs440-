import { useCallback, useEffect, useRef, useState } from 'react'
import { useArchive } from '../hooks/useArchive'
import { locationsApi } from '../services/locationsApi'
import { buildHomeChapters, chapterIndexAtProgress } from '../services/homeChapters'
import ProtectedImage from './ProtectedImage'
import styles from './HomeShowcase.module.css'

const manualQuery = '(prefers-reduced-motion: reduce), (max-height: 600px)'

function ChapterImage({ chapter }) {
  const [failed, setFailed] = useState([])
  const [loaded, setLoaded] = useState(null)
  const cover = chapter.covers.find(item => !failed.includes(item.src))
  const source = cover?.src
  const onError = useCallback(() => setFailed(items => items.includes(source) ? items : [...items, source]), [source])
  return <>
    {(!cover || loaded !== source) && <div className={styles.imagePlaceholder}>
      <span>{cover ? 'Uncovering the record…' : 'No image available yet'}</span>
      {!cover && <small>You can still explore this {chapter.kind === 'document' ? 'writing' : 'place'}.</small>}
    </div>}
    {cover && <ProtectedImage src={source} alt={cover.alt} data-kind={cover.kind}
      className={`${styles.image} ${loaded === source ? styles.loaded : ''}`} onError={onError} onLoad={() => setLoaded(source)} />}
  </>
}

// Inspired by 21st.dev's Scroll Gallery (30118): native sticky positioning and
// passive scroll measurement preserve ordinary page scrolling without GSAP.
export default function HomeShowcase({ initialQuery = '' }) {
  const documents = useArchive('list', { page: 1, page_size: 6 })
  const [places, setPlaces] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const [query, setQuery] = useState(initialQuery)
  const [active, setActive] = useState(0)
  const [manual, setManual] = useState(() => typeof window !== 'undefined' && window.matchMedia(manualQuery).matches)
  const track = useRef(null)
  const stage = useRef(null)
  useEffect(() => {
    const controller = new AbortController()
    locationsApi.list({ signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setPlaces({ data }) })
      .catch(error => { if (!controller.signal.aborted) setPlaces({ data: [], error }) })
    return () => controller.abort()
  }, [attempt])
  useEffect(() => {
    const preference = window.matchMedia(manualQuery)
    const change = () => setManual(preference.matches)
    preference.addEventListener('change', change)
    return () => preference.removeEventListener('change', change)
  }, [])
  const chapters = buildHomeChapters(documents.data?.items || [], places?.data || [])
  const ready = !documents.loading && places !== null
  const scrollEnabled = !manual && chapters.length > 1
  const index = Math.min(active, Math.max(0, chapters.length - 1))
  const chapter = chapters[index]
  useEffect(() => {
    if (!ready || !scrollEnabled) return
    let frame = null
    function measure() {
      frame = null
      if (!track.current || !stage.current) return
      const bounds = track.current.getBoundingClientRect()
      const distance = bounds.height - stage.current.offsetHeight
      if (distance > 0) setActive(chapterIndexAtProgress(-bounds.top / distance, chapters.length))
    }
    function schedule() { if (frame === null) frame = requestAnimationFrame(measure) }
    schedule()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      if (frame !== null) cancelAnimationFrame(frame)
    }
  }, [ready, scrollEnabled, chapters.length])
  function show(next) {
    if (next < 0 || next >= chapters.length) return
    setActive(next)
    if (scrollEnabled && track.current && stage.current) {
      const bounds = track.current.getBoundingClientRect()
      const distance = bounds.height - stage.current.offsetHeight
      window.scrollTo({ top: window.scrollY + bounds.top + (next / (chapters.length - 1)) * distance, behavior: 'instant' })
    }
  }
  function retry() { documents.retry(); setPlaces(null); setAttempt(value => value + 1) }
  const search = <form className={styles.search} role="search" onSubmit={event => {
    event.preventDefault()
    window.location.hash = `#${new URLSearchParams({ view: 'browse', q: query.trim() })}`
  }}>
    <label htmlFor="home-story-search" className={styles.srOnly}>Search the archive</label>
    <input id="home-story-search" type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search a place, writing, or phrase…" />
    <button type="submit">Search <span aria-hidden="true">→</span></button>
  </form>
  return <div className={styles.page}>
    <header className={styles.introduction}>
      <p className={styles.eyebrow}>FOLLOW A THREAD THROUGH THE ARCHIVE</p>
      <h1>One record. A world of stories.</h1>
    </header>
    {!ready || !chapter ? <section className={styles.loadState}>
      {search}
      {!ready ? <p role="status">Opening the collection…</p> : documents.error || places?.error ? <div role="alert"><h2>The collection could not be loaded</h2><p>Please try again.</p><button type="button" onClick={retry}>Try again</button></div> : <><h2>The story starts with the first record.</h2><p>Documents and places will appear here as they are added.</p><a href="#view=upload">Add a document →</a></>}
    </section> : <>
      <section ref={track} className={styles.track} data-scroll={scrollEnabled} style={{ '--transitions': chapters.length - 1 }} aria-label="A journey through documents and places">
        <div ref={stage} className={styles.stage}>
          <div className={styles.toolbar}>
            <div className={styles.collectionLinks}><a href="#view=browse">Browse all writings ↗</a><a href="#view=locations">Explore places ↗</a></div>
            {search}
          </div>
          {(documents.error || places?.error) && <p className={styles.partialError} role="status">Part of the collection could not be loaded. <button type="button" onClick={retry}>Retry</button></p>}
          <div className={styles.content}>
            <figure className={styles.media}>
              <a className={styles.imageArea} href={chapter.href} aria-label={`${chapter.kind === 'document' ? 'Read' : 'Explore'} ${chapter.title}`}>
                {chapters.map((item, itemIndex) => Math.abs(itemIndex - index) <= 1 && <div key={item.id} className={`${styles.slide} ${itemIndex === index ? styles.activeSlide : ''}`} aria-hidden={itemIndex !== index}>
                  <ChapterImage chapter={item} />
                </div>)}
                <span className={styles.imageType}>{chapter.kind === 'document' ? 'FROM THE SCANNED COLLECTION' : 'A PLACE IN THE ARCHIVE'}</span>
                <span className={styles.imageHint} aria-hidden="true">↗ {chapter.kind === 'document' ? 'Open writing' : 'Explore place'}</span>
              </a>
              <figcaption>{chapter.kind === 'document' ? 'Read the record alongside its original scan.' : 'Follow this place to its photographs and connected writings.'}</figcaption>
            </figure>
            <article key={chapter.id} className={styles.story}>
              <p className={styles.eyebrow}>{chapter.kind === 'document' ? 'THE WRITING' : 'THE PLACE'} <span>{String(index + 1).padStart(2, '0')}</span></p>
              <h2>{chapter.title}</h2>
              <p className={styles.subtitle}>{chapter.subtitle}</p>
              <p className={styles.description}>{chapter.description}</p>
              {chapter.facts.length > 0 && <dl>{chapter.facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
              <a className={styles.openRecord} href={chapter.href}>{chapter.kind === 'document' ? 'Read this writing' : 'Explore this place'} <span aria-hidden="true">→</span></a>
            </article>
          </div>
          <footer className={styles.footer}>
            <p role="status" aria-live="polite" aria-atomic="true"><strong>{String(index + 1).padStart(2, '0')}</strong> / {String(chapters.length).padStart(2, '0')} <span>{chapter.title}</span></p>
            <nav className={styles.controls} aria-label="Featured records">
              <button type="button" disabled={index === 0} onClick={() => show(index - 1)}>← Previous</button>
              <div className={styles.steps}>{chapters.map((item, step) => <button key={item.id} type="button" aria-label={`Show ${item.title}`} title={item.title} aria-current={step === index ? 'step' : undefined} onClick={() => show(step)}>{String(step + 1).padStart(2, '0')}</button>)}</div>
              <button type="button" disabled={index === chapters.length - 1} onClick={() => show(index + 1)}>Next →</button>
            </nav>
          </footer>
          <p className={styles.scrollHint}>{scrollEnabled ? index === chapters.length - 1 ? 'Keep scrolling to continue beyond the collection.' : 'Scroll to turn to the next record ↓' : 'Use Previous and Next to explore the collection.'}</p>
        </div>
      </section>
      <nav className={styles.exploreMore} aria-label="Continue exploring"><span>There is more to discover.</span><a href="#view=browse">Browse all documents →</a><a href="#view=locations">Explore all places →</a></nav>
    </>}
  </div>
}
