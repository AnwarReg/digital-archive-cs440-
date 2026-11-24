import { useNearViewport } from '../hooks/useNearViewport'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useArchive } from '../hooks/useArchive'
import { locationsApi } from '../services/locationsApi'
import { buildHomeChapters } from '../services/homeChapters'
import ProtectedImage from './ProtectedImage'
import styles from './HomeShowcase.module.css'


function ChapterImage({ chapter }) {
  const [frame, visible] = useNearViewport()
  const [failed, setFailed] = useState([])
  const [loaded, setLoaded] = useState(null)
  const cover = chapter.covers.find(item => !failed.includes(item.src))
  const source = cover?.src
  const onError = useCallback(() => setFailed(items => items.includes(source) ? items : [...items, source]), [source])
  return <div ref={frame} className={styles.chapterImage}>
    {(!cover || loaded !== source) && <div className={styles.imagePlaceholder}>
      <span>{cover ? 'Uncovering the record…' : 'No image available yet'}</span>
      {!cover && <small>You can still explore this {chapter.kind === 'document' ? 'writing' : 'place'}.</small>}
    </div>}
    {cover && visible && <ProtectedImage src={source} alt={cover.alt} data-kind={cover.kind} decoding="async"
      className={`${styles.image} ${loaded === source ? styles.loaded : ''}`} onError={onError} onLoad={() => setLoaded(source)} />}
  </div>
}

// Equirectangular Earth texture projected onto a shaded sphere locally.
function EarthSurface({ rotation, running }) {
  const canvas = useRef(null)
  const settings = useRef({ rotation, running })
  useEffect(() => { settings.current = { rotation, running } }, [rotation, running])
  useEffect(() => {
    let frame, disposed = false
    const texture = new Image()
    texture.src = '/earth-surface.jpg'
    texture.onload = () => {
      if (disposed) return
      const source = document.createElement('canvas')
      source.width = 1024; source.height = 512
      const sourceContext = source.getContext('2d', { willReadFrequently: true })
      sourceContext.drawImage(texture, 0, 0, 1024, 512)
      const pixels = sourceContext.getImageData(0, 0, 1024, 512).data
      const context = canvas.current.getContext('2d')
      const size = 320
      const output = context.createImageData(size, size)
      const points = []
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const nx = (x + .5 - size / 2) / (size / 2)
        const ny = -(y + .5 - size / 2) / (size / 2)
        const radius = nx * nx + ny * ny
        if (radius > 1) continue
        const z = Math.sqrt(1 - radius)
        points.push([4 * (y * size + x), nx, ny, z, .3 + .7 * Math.max(0, -.35 * nx + .3 * ny + .88 * z)])
      }
      let previous = 0, spin = 0, lastView = null
      function render(time) {
        if (disposed) return
        const { rotation: angle, running: animate } = settings.current
        if (animate && previous) spin += Math.min(time - previous, 100) * .00008
        previous = time
        const view = `${angle.x}:${angle.y}:${spin}`
        if (view === lastView) { frame = requestAnimationFrame(render); return }
        lastView = view
        const tilt = angle.x * Math.PI / 180
        const longitude = angle.y * Math.PI / 180 + spin
        const cos = Math.cos(tilt), sin = Math.sin(tilt)
        for (const [index, x, y, z, light] of points) {
          const latitude = Math.asin(Math.max(-1, Math.min(1, y * cos - z * sin)))
          const lon = Math.atan2(x, y * sin + z * cos) + longitude
          const u = ((.5 + lon / (2 * Math.PI)) % 1 + 1) % 1
          const v = .5 - latitude / Math.PI
          const sample = 4 * (Math.min(511, Math.floor(v * 512)) * 1024 + Math.floor(u * 1024))
          output.data[index] = pixels[sample] * light
          output.data[index + 1] = pixels[sample + 1] * light
          output.data[index + 2] = pixels[sample + 2] * light
          output.data[index + 3] = 255
        }
        context.putImageData(output, 0, 0)
        frame = requestAnimationFrame(render)
      }
      frame = requestAnimationFrame(render)
    }
    return () => { disposed = true; cancelAnimationFrame(frame); texture.onload = null }
  }, [])
  return <canvas ref={canvas} width="320" height="320" className={styles.earthSurface} aria-hidden="true" />
}

function InteractiveGlobe({ places }) {
  const initial = { x: -(places[0]?.latitude ?? 0), y: places[0]?.longitude ?? 0 }
  const [rotation, setRotation] = useState(initial)
  const [selectedId, setSelectedId] = useState(null)
  const opener = useRef(null)
  const preview = useRef(null)
  useEffect(() => { if (selectedId != null) preview.current?.focus() }, [selectedId])
  function closePreview() { setSelectedId(null); opener.current?.focus() }
  const selected = places.find(place => place.id === selectedId)
  function select(place, button) {
    opener.current = button
    setSelectedId(place.id)
  }
  const [dragging, setDragging] = useState(false)
  const [focused, setFocused] = useState(false)
  const [hovered, setHovered] = useState(false)
  const pointer = useRef(null)
  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
    let frame, previous = null
    function animate(time) {
      if (!preference.matches && !document.hidden && !dragging && !focused && !hovered && selectedId == null) {
        if (previous != null) {
          const delta = Math.min(time - previous, 50) * .003
          setRotation(current => ({ ...current, y: (current.y + delta) % 360 }))
        }
      }
      previous = time
      frame = requestAnimationFrame(animate)
    }
    frame = requestAnimationFrame(animate)
    return () => cancelAnimationFrame(frame)
  }, [dragging, focused, hovered, selectedId])
  function turn(dx, dy) {
    setRotation(current => ({ x: Math.max(-70, Math.min(70, current.x + dy)), y: current.y + dx }))
  }
  function endDrag() { pointer.current = null; setDragging(false) }
  return <div className={styles.globeWrap}>
    <div className={styles.globe} tabIndex={0} role="group" aria-label="Interactive globe"
      aria-description="Drag to rotate. Use arrow keys to rotate when focused, or Home to reset."
      data-dragging={dragging}
      onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false) }}
      onPointerDown={event => {
        if (event.button !== 0 || event.target.closest('button')) return
        setSelectedId(null)
        pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
        event.currentTarget.setPointerCapture(event.pointerId)
        setDragging(true)
      }}
      onPointerMove={event => {
        const previous = pointer.current
        if (!previous || previous.id !== event.pointerId) return
        turn((event.clientX - previous.x) * .6, -(event.clientY - previous.y) * .4)
        pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
      }}
      onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}
      onKeyDown={event => {
        const turns = { ArrowLeft: [-15, 0], ArrowRight: [15, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }
        if (turns[event.key]) { event.preventDefault(); turn(...turns[event.key]) }
        if (event.key === 'Home') { event.preventDefault(); setRotation(initial) }
      }}>
      <EarthSurface rotation={rotation} running={false} />
      {places.map(place => {
        const lat = place.latitude * Math.PI / 180
        const lon = (place.longitude - rotation.y) * Math.PI / 180
        const tilt = rotation.x * Math.PI / 180
        const x = Math.cos(lat) * Math.sin(lon)
        const y = Math.sin(lat) * Math.cos(tilt) + Math.cos(lat) * Math.cos(lon) * Math.sin(tilt)
        const z = -Math.sin(lat) * Math.sin(tilt) + Math.cos(lat) * Math.cos(lon) * Math.cos(tilt)
        if (z <= .05) return null
        return <button key={place.id} type="button" className={styles.placeMarker}
          style={{ left: `${50 + x * 50}%`, top: `${50 - y * 50}%` }}
          aria-label={`Explore ${place.name}`} aria-pressed={selectedId === place.id} title={place.name}
          onPointerDown={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}
          aria-expanded={selectedId === place.id} aria-controls={selectedId === place.id ? 'globe-place-preview' : undefined}
          onClick={event => select(place, event.currentTarget)} />
      })}
    </div>
    {selected && <section id="globe-place-preview" ref={preview} tabIndex={-1} className={styles.mapPopover}
      aria-label={`Preview of ${selected.name}`} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); closePreview() } }}>
      <button type="button" className={styles.closePreview} onClick={closePreview} aria-label="Close place preview">×</button>
      <a className={styles.previewLink} href={`#${new URLSearchParams({ view: 'location', id: selected.id })}`} aria-label={`Open ${selected.name}`}>
      {selected.thumbnail && <ProtectedImage src={selected.thumbnail} alt={`Photograph of ${selected.name}`} className={styles.previewPhoto} />}
      <div className={styles.previewCopy}><strong>{selected.name}</strong>
        <small>{[selected.modern_name, selected.region].filter(Boolean).join(' · ')}</small>
        {selected.description && <p>{selected.description}</p>}
        {Number.isFinite(selected.document_count) && <span>{selected.document_count} linked {selected.document_count === 1 ? 'writing' : 'writings'}</span>}
        <span>Open this place ↗</span>
      </div>
      </a>
    </section>}
    {!places.length && <p className={styles.globeEmpty}>Places will appear here when coordinates are added.</p>}

  </div>
}

export default function HomeShowcase({ initialQuery = '', navigation }) {
  const documents = useArchive('list', { page: 1, page_size: 50 })
  const [places, setPlaces] = useState(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    locationsApi.list({ signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setPlaces({ data }) })
      .catch(error => { if (!controller.signal.aborted) setPlaces({ data: [], error }) })
    return () => controller.abort()
  }, [attempt])
  const chapters = buildHomeChapters(documents.data?.items || [], places?.data || [], Infinity)
    .filter(item => item.kind === 'document')
    .map(item => ({ ...item, covers: item.covers.filter(cover => cover.kind === 'place') }))
    .filter(item => item.covers.length > 0)
  const ready = !documents.loading && places !== null
  function retry() { documents.retry(); setPlaces(null); setAttempt(value => value + 1) }
  return <div className={styles.page}>
    <header className={styles.introduction}>
      <p className={styles.eyebrow}>FOLLOW A THREAD THROUGH THE ARCHIVE</p>
      <h1>History lives in the places<br />we remember.</h1>
      <p className={styles.heroCopy}>Explore writings and places connected to the trans-Atlantic slave trade. Follow the original records, discover their context, and make connections across the archive.</p>
      <div className={styles.heroActions}><a className={styles.openRecord} href="#view=browse">Explore the archive →</a><a href="#view=locations">Discover places ↗</a></div>
      <p className={styles.heroFootnote}>WRITINGS · PLACES · HISTORICAL CONNECTIONS</p>
    </header>
    <div className={styles.heroNavigation}>{navigation}</div>
    <section id="welcome" tabIndex={-1} className={styles.welcome} aria-labelledby="welcome-title">
      <div><p className={styles.eyebrow}>WELCOME TO THE DIGITAL ARCHIVE</p><h2 id="welcome-title">Original records.<br />New connections.</h2></div>
      <div><p>This collection brings together archival writings and the places connected to the trans-Atlantic slave trade. Read original scanned pages, explore available transcriptions, and follow the geographical connections within the records.</p>
      <form className={styles.homeSearch} role="search" onSubmit={event => { event.preventDefault(); const query = new FormData(event.currentTarget).get('q').trim(); window.location.hash = new URLSearchParams({ view: 'browse', q: query }).toString() }}>
        <label className={styles.srOnly} htmlFor="collection-search">Search the archive</label><input id="collection-search" name="q" type="search" defaultValue={initialQuery} placeholder="Search a place, reference, or phrase…" /><button type="submit">Search →</button>
      </form></div>
    </section>
    <section id="explore" tabIndex={-1} className={styles.exploreSection} aria-labelledby="explore-title">
      <p className={styles.eyebrow}>FIND YOUR STARTING POINT</p><h2 id="explore-title">Explore the archive</h2>
      <div className={styles.pathways}>
        <a href="#view=browse"><span className={styles.pathNumber}>01 / WRITINGS</span><h3>Read the records</h3><p>Browse archival writings, scanned pages, and available transcriptions.</p><span className={styles.pathAction}>Browse the collection <span aria-hidden="true">↗</span></span></a>
        <a href="#view=locations"><span className={styles.pathNumber}>02 / PLACES</span><h3>Discover the places</h3><p>Explore photographs and the writings connected to each location.</p><span className={styles.pathAction}>Discover places <span aria-hidden="true">↗</span></span></a>
        <a href="#view=map"><span className={styles.pathNumber}>03 / GEOGRAPHY</span><h3>Follow the connections</h3><p>Navigate the map to see where the archive’s records lead.</p><span className={styles.pathAction}>Open the map <span aria-hidden="true">↗</span></span></a>
      </div>
    </section>
    <section id="featured" tabIndex={-1} className={styles.featuredSection} aria-label="Featured writings">
      <div className={styles.featuredHeading}><div><p className={styles.eyebrow}>A CLOSER LOOK</p><h2>Featured writings</h2></div><a href="#view=browse">Browse all writings ↗</a></div>
      {!ready && <p role="status">Opening the collection…</p>}
      {(documents.error || places?.error) && <p role="alert">Part of the collection could not be loaded. <button type="button" onClick={retry}>Try again</button></p>}
      {ready && chapters.length > 0 && <ul className={styles.featuredGrid}>
        {chapters.map(chapter => <li key={chapter.id}>
          <a className={styles.featuredCard} href={chapter.href} aria-label={`Explore writing ${chapter.title}`}>
            <div className={styles.featuredPhoto}><ChapterImage chapter={chapter} /></div>
            <div className={styles.featuredCardFooter}><span>Explore writing</span><span aria-hidden="true">↗</span></div>
          </a>
        </li>)}
      </ul>}
      {ready && !chapters.length && !documents.error && !places?.error && <p>Featured writings will appear here when their linked places have photographs. <a href="#view=browse">Browse the archive →</a></p>}
    </section>
    <section id="geography" tabIndex={-1} className={styles.world} aria-labelledby="world-heading">
      <div><p className={styles.eyebrow}>A CONNECTED HISTORY</p><h2 id="world-heading">Explore the places in the archive.</h2><p>Follow the gold markers to real places in the collection. Select a place to discover its photographs and connected writings.</p><a className={styles.openRecord} href="#view=map">Open full map ↗</a></div>
      {places === null ? <p role="status">Loading archive places…</p> : places.error ? <p role="alert">Places could not be loaded. <button type="button" onClick={retry}>Try again</button></p> : <InteractiveGlobe
        key={places.data.map(place => `${place.id}:${place.latitude}:${place.longitude}`).join('|')}
        places={places.data.filter(place => Number.isFinite(place.latitude) && Number.isFinite(place.longitude) && Math.abs(place.latitude) <= 90 && Math.abs(place.longitude) <= 180)} /> }
    </section>
  </div>
}
