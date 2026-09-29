import { useCallback, useRef, useState } from 'react'
import ProtectedImage from './ProtectedImage'
import styles from '../App.module.css'

export default function ScanViewer({ page }) {
  const [zoom, setZoom] = useState(1)
  const [failed, setFailed] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const handleError = useCallback(() => setFailed(true), [])
  const viewport = useRef(null)
  const drag = useRef(null)
  return <section className={styles.scanPanel} aria-label="Scanned page viewer">
    <div className={styles.viewerToolbar}><span>PAGE VIEWER</span><div className={styles.inline}>
      <button aria-label="Zoom out" disabled={zoom <= 1} onClick={() => setZoom(Math.max(1, zoom - .25))}>−</button>
      <output aria-live="polite">{Math.round(zoom * 100)}%</output>
      <button aria-label="Zoom in" disabled={zoom >= 3} onClick={() => setZoom(Math.min(3, zoom + .25))}>+</button>
      <button onClick={() => { setZoom(1); viewport.current?.scrollTo(0, 0) }}>Reset</button>
    </div></div>
    <div ref={viewport} className={styles.scanViewport} tabIndex={0} aria-label="Image. Use arrow keys to scroll when zoomed, or drag to pan."
      onPointerDown={event => { if (zoom > 1) { drag.current = { x: event.clientX, y: event.clientY, left: event.currentTarget.scrollLeft, top: event.currentTarget.scrollTop }; event.currentTarget.setPointerCapture(event.pointerId) } }}
      onPointerMove={event => { if (drag.current) { event.currentTarget.scrollLeft = drag.current.left + drag.current.x - event.clientX; event.currentTarget.scrollTop = drag.current.top + drag.current.y - event.clientY } }}
      onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}>
      {failed || !page.image ? <p role="alert">This image could not be loaded. <button onClick={() => { setFailed(false); setLoaded(false) }}>Retry</button></p> : <>
        {!loaded && <p role="status">Loading page…</p>}
        <ProtectedImage draggable="false" src={page.image} alt={`Scanned page for ${page.file}, ${page.reference}.`} style={{ width: `${zoom * 100}%`, maxWidth: 'none' }} onLoad={() => setLoaded(true)} onError={handleError} />
      </>}
    </div>
  </section>
}
