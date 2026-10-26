import { useCallback, useEffect, useRef, useState } from 'react'
import { documentCoverCandidates } from '../services/documentCovers'
import ProtectedImage from './ProtectedImage'
import styles from './DocumentCard.module.css'

export default function DocumentCardPreview({ document, places, immersive = false }) {
  const frame = useRef(null)
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined')
  const [failed, setFailed] = useState([])
  const [loaded, setLoaded] = useState(null)
  const candidates = documentCoverCandidates(document, places)
  const cover = candidates.find(candidate => !failed.includes(candidate.src))
  const source = cover?.src
  const onError = useCallback(() => setFailed(items => items.includes(source) ? items : [...items, source]), [source])
  useEffect(() => {
    if (visible) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setVisible(true)
    }, { rootMargin: '240px' })
    observer.observe(frame.current)
    return () => observer.disconnect()
  }, [visible])
  return <div ref={frame} className={`${styles.preview} ${immersive ? styles.immersive : ''}`}>
    {(!cover || loaded !== source) && <div className={styles.placeholder} aria-hidden="true">
      <svg viewBox="0 0 40 52"><path d="M6 2h19l9 9v39H6V2Z" /><path d="M25 2v10h9M12 21h16M12 28h16M12 35h12" /></svg>
      <span>{cover ? 'Loading the record…' : candidates.length ? 'Preview unavailable' : 'No scan added yet'}</span>
    </div>}
    {cover && visible && <ProtectedImage src={source} alt={cover.alt} loading="lazy" decoding="async"
      className={`${styles.previewImage} ${cover.kind === 'scan' ? styles.scan : styles.placePhoto} ${loaded === source ? styles.loaded : ''}`}
      onError={onError} onLoad={() => setLoaded(source)} />}
    <span className={styles.imageLabel}>{cover?.label || 'Archival document'}</span>
    {document.page_count > 0 && <span className={styles.pageCount}>{document.page_count} {document.page_count === 1 ? 'page' : 'pages'}</span>}
  </div>
}
