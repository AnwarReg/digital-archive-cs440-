import { useEffect, useState } from 'react'
import { request } from '../services/api'
import { runPool } from '../services/uploadQueue'
import styles from './PlaceFlowHero.module.css'

// Resolve each protected photo once, then reuse its blob URL across the loop.
// Duplicate strips never cause duplicate authenticated image downloads.
function usePhotoSources(sources) {
  const key = JSON.stringify(sources)
  const [state, setState] = useState(null)
  useEffect(() => {
    const controller = new AbortController()
    const urls = new Map()
    runPool(JSON.parse(key), async source => {
      try {
        const blob = await request(source.slice(4), { blob: true, signal: controller.signal })
        if (controller.signal.aborted) return
        const url = URL.createObjectURL(blob)
        urls.set(source, url)
        setState(previous => ({ key, photos: { ...(previous?.key === key ? previous.photos : {}), [source]: url } }))
      } catch {
        if (!controller.signal.aborted) setState(previous => ({ key, photos: { ...(previous?.key === key ? previous.photos : {}), [source]: null } }))
      }
    }, { limit: 4, signal: controller.signal })
    return () => { controller.abort(); urls.forEach(url => URL.revokeObjectURL(url)) }
  }, [key])
  return state?.key === key ? state.photos : {}
}

export default function PlaceFlowHero({ places, onBrowse, onAdd }) {
  const [paused, setPaused] = useState(false)
  const photos = places.filter(place => place.thumbnail?.startsWith('/api/')).slice(0, 8).map(place => ({
    ...place, source: place.thumbnail.replace(/([?&])variant=thumbnail(?=&|$)/, '$1variant=full'),
  }))
  const sources = usePhotoSources([...new Set(photos.map(photo => photo.source))])
  // A complete strip must be wider than the viewport, even with only one place.
  const strip = Array.from({ length: Math.max(6, photos.length) }, (_, index) => photos[index % photos.length]).filter(Boolean)
  return <section className={styles.hero} aria-labelledby="place-flow-heading">
    <div className={styles.introduction}>
      <p className={styles.eyebrow}>THE LANDSCAPES BEHIND THE RECORDS</p>
      <h1 id="place-flow-heading">Every place holds a story.</h1>
      <p>Explore the towns, forts, and coastlines connected to the writings in this archive.</p>
    </div>
    <div className={styles.viewport} data-paused={paused}>
      <div className={styles.track}>
        {[0, 1].map(copy => <ul className={styles.strip} key={copy} aria-hidden={copy === 1 ? true : undefined} aria-label={copy === 0 ? 'Photographs of archive places' : undefined}>
          {strip.map((place, index) => <li key={`${place.id}-${index}`} aria-hidden={index >= photos.length ? true : undefined}>
            <a className={styles.placeLink} href={`#${new URLSearchParams({ view: 'location', id: place.id })}`}
              tabIndex={copy === 0 && index < photos.length ? undefined : -1}
              aria-label={`Explore ${place.name}`}>
            <figure className={styles.photo}>
              <div className={styles.imageFrame}>
                {sources[place.source] ? <img src={sources[place.source]} alt={copy === 0 && index < photos.length ? `Photograph of ${place.name}` : ''} decoding="async" onError={event => { event.currentTarget.style.display = 'none' }} /> : null}
                <span className={styles.imageFallback} aria-hidden="true">{sources[place.source] === null ? 'Photograph unavailable' : 'From the archive'}</span>
              </div>
              <figcaption><span>{place.region || 'Place in the archive'}</span><strong>{place.name}</strong></figcaption>
            </figure>
            </a>
          </li>)}
        </ul>)}
      </div>
    </div>
    <div className={styles.actions}>
      <button type="button" className={styles.primary} onClick={onBrowse}>Explore the places <span aria-hidden="true">↓</span></button>
      <button type="button" className={styles.add} onClick={onAdd}>Add a place</button>
    </div>
    <div className={styles.footer}>
      <p>Scroll down to follow a place into the archive <span aria-hidden="true">↓</span></p>
      <button type="button" className={styles.pause} onClick={() => setPaused(value => !value)} aria-label={paused ? 'Resume moving photographs' : 'Pause moving photographs'}>
        <span aria-hidden="true">{paused ? '▷' : 'Ⅱ'}</span> {paused ? 'Resume photos' : 'Pause photos'}
      </button>
    </div>
  </section>
}
