import { useCallback, useEffect, useId, useRef, useState } from 'react'
import ProtectedImage from './ProtectedImage'
import styles from './PlaceGalleryCard.module.css'

// Bento composition inspired by the user's gallery reference, adapted to the
// archive's existing palette, protected media, and place-detail navigation.
export default function PlaceGalleryCard({ place, featured = false }) {
  const headingId = useId()
  const card = useRef(null)
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined')
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const onError = useCallback(() => setFailed(true), [])
  // The list's thumbnail identifies the first ordered photo. Use its full web
  // derivative for a large cover; originals and private storage keys stay private.
  const cover = place.thumbnail?.replace(/([?&])variant=thumbnail(?=&|$)/, '$1variant=full')
  useEffect(() => {
    if (visible || !cover) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setVisible(true)
    }, { rootMargin: '240px' })
    observer.observe(card.current)
    return () => observer.disconnect()
  }, [visible, cover])

  return <a ref={card} className={`${styles.card} ${featured ? styles.featured : ''}`} href={`#${new URLSearchParams({ view: 'location', id: place.id })}`}
    aria-labelledby={headingId} onFocus={() => setVisible(true)}>
    <div className={styles.imageFrame}>
      {(!loaded || failed || !cover) && <div className={styles.placeholder} aria-hidden="true">
        <svg viewBox="0 0 100 86" fill="none"><path d="m6 23 29-12 30 12 29-12v57L65 80 35 68 6 80V23Z" /><path d="M35 11v57m30-45v57" /><path d="M68 27c0 13-18 29-18 29S32 40 32 27a18 18 0 1 1 36 0Z" /><circle cx="50" cy="27" r="6" /></svg>
        <span>{failed ? 'Photograph unavailable' : cover ? 'Loading photograph…' : 'A place in the records'}</span>
        <small>{failed ? 'Open this place to explore its records' : !cover ? 'No photograph added yet' : 'From the archive’s collection'}</small>
      </div>}
      {cover && visible && !failed && <ProtectedImage src={cover} alt={`Photograph of ${place.name}`}
        className={`${styles.image} ${loaded ? styles.loaded : ''}`} loading="lazy" decoding="async"
        onLoad={() => setLoaded(true)} onError={onError} />}
      {place.kind && <span className={styles.kind}>{place.kind}</span>}
    </div>
    <div className={styles.caption}>
      <p className={styles.region}>{place.region || 'Historical place'}</p>
      <h2 id={headingId}>{place.name}</h2>
      <p className={styles.modernName}>{place.modern_name ? `Today: ${place.modern_name}` : 'Discover its place in the archive.'}</p>
      <span className={styles.explore} aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 12h16m-6-6 6 6-6 6" /></svg></span>
    </div>
  </a>
}
