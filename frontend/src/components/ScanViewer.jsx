import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import ProtectedImage from './ProtectedImage'
import { DOUBLE_CLICK_ZOOM, MAX_ZOOM, MIN_ZOOM, anchorCorrection, fitSize, fractionAlong, frameHeight, stepZoom, wheelZoom } from '../services/viewerZoom'
import styles from './ScanViewer.module.css'

// The scan on a dark reading table: fitted whole at 100%, zoomable to 500%, draggable when zoomed.
// `pager` = { index, total, onPrevious, onNext } adds page controls and the ←/→ keys.
// The viewer stays mounted across page turns, so full screen and keyboard focus survive them;
// only the state that belongs to one image is reset when `src` changes.
export default function ScanViewer({ src, alt, pager }) {
  const [zoom, setZoom] = useState(1)
  const [failed, setFailed] = useState(false)
  const [loaded, setLoaded] = useState(false)
  // The image's own size, tagged with its src. The previous page's size keeps the frame's height
  // steady while the next page loads; the fit only uses the size of the image actually shown.
  const [natural, setNatural] = useState(null)
  const [shownSrc, setShownSrc] = useState(src)
  if (src !== shownSrc) {
    setShownSrc(src)
    setZoom(MIN_ZOOM)
    setFailed(false)
    setLoaded(false)
  }
  const [box, setBox] = useState(null)
  const [fullscreen, setFullscreen] = useState(false)
  const frame = useRef(null)
  const viewport = useRef(null)
  const drag = useRef(null)
  const anchor = useRef(null)
  const zoomRef = useRef(zoom)
  // Event listeners outlive a render, so they read the current zoom through a ref.
  useLayoutEffect(() => { zoomRef.current = zoom }, [zoom])
  const handleError = useCallback(() => setFailed(true), [])

  // Zoom to `next`, keeping the spot under the pointer (clientX, clientY) still; the viewer's centre by default.
  const zoomTo = useCallback((next, clientX, clientY) => {
    const element = viewport.current
    const image = element?.querySelector('img')
    if (!element || next === zoomRef.current) return
    if (image) {
      const box = element.getBoundingClientRect()
      const x = clientX ?? box.left + box.width / 2
      const y = clientY ?? box.top + box.height / 2
      const rect = image.getBoundingClientRect()
      anchor.current = { x, y, fx: fractionAlong(x, rect.left, rect.width), fy: fractionAlong(y, rect.top, rect.height) }
    }
    setZoom(next)
  }, [])

  // After the image has been resized, scroll so the anchored spot is back under the pointer.
  useLayoutEffect(() => {
    const element = viewport.current
    const pending = anchor.current
    const image = element?.querySelector('img')
    anchor.current = null
    if (!element || !pending || !image) return
    const rect = image.getBoundingClientRect()
    element.scrollLeft += anchorCorrection(pending.fx, rect.left, rect.width, pending.x)
    element.scrollTop += anchorCorrection(pending.fy, rect.top, rect.height, pending.y)
  }, [zoom])

  // A new page starts at the top-left with no zoom in progress.
  useEffect(() => {
    anchor.current = null
    viewport.current?.scrollTo(0, 0)
  }, [src])

  // Fit to the space actually available, including after a resize or entering full screen.
  useEffect(() => {
    const element = viewport.current
    if (!element) return
    const measure = () => {
      const style = getComputedStyle(element)
      const padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
      setBox({
        width: element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        height: element.clientHeight - padY,
        padY,
        maxHeight: window.innerHeight * 0.82,
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // Ctrl/⌘ + wheel and trackpad pinch. A non-passive listener is needed to stop the page zooming too.
  useEffect(() => {
    const element = viewport.current
    if (!element) return
    const onWheel = event => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      zoomTo(wheelZoom(zoomRef.current, event.deltaY), event.clientX, event.clientY)
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [zoomTo])

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === frame.current)
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  const fitted = fitSize(natural?.src === src ? natural : null, box)
  // Outside full screen, size the frame to the scan so only a thin edge of the table shows.
  const height = fullscreen ? null : frameHeight(natural, box?.width, { padding: box?.padY ?? 0, max: box?.maxHeight })
  const imageStyle = fitted ? { width: `${fitted.width * zoom}px`, height: `${fitted.height * zoom}px` } : { maxWidth: '100%', maxHeight: '100%' }
  const zoomed = zoom > MIN_ZOOM

  function onKeyDown(event) {
    if (event.key === '+' || event.key === '=') { event.preventDefault(); zoomTo(stepZoom(zoom, +1)) }
    else if (event.key === '-' || event.key === '_') { event.preventDefault(); zoomTo(stepZoom(zoom, -1)) }
    else if (event.key === '0') { event.preventDefault(); zoomTo(MIN_ZOOM) }
    // While zoomed, the arrow keys scroll the scan; at 100% they turn the page.
    else if (!zoomed && pager && event.key === 'ArrowLeft' && pager.index > 0) { event.preventDefault(); pager.onPrevious() }
    else if (!zoomed && pager && event.key === 'ArrowRight' && pager.index < pager.total - 1) { event.preventDefault(); pager.onNext() }
  }

  return <section ref={frame} className={styles.frame} aria-label="Scanned page viewer">
    <div className={styles.toolbar} role="toolbar" aria-label="Zoom">
      <button aria-label="Zoom out" disabled={zoom <= MIN_ZOOM} onClick={() => zoomTo(stepZoom(zoom, -1))}>−</button>
      <output aria-live="polite" aria-label="Zoom level">{Math.round(zoom * 100)}%</output>
      <button aria-label="Zoom in" disabled={zoom >= MAX_ZOOM} onClick={() => zoomTo(stepZoom(zoom, +1))}>+</button>
      <span className={styles.divider} aria-hidden="true" />
      <button onClick={() => { zoomTo(MIN_ZOOM); viewport.current?.scrollTo(0, 0) }}>Reset</button>
      {document.fullscreenEnabled && <button aria-label={fullscreen ? 'Exit full screen' : 'Full screen'} title={fullscreen ? 'Exit full screen' : 'Full screen'}
        onClick={() => fullscreen ? document.exitFullscreen() : frame.current?.requestFullscreen()}>{fullscreen ? '⤡' : '⤢'}</button>}
    </div>

    <div ref={viewport} className={`${styles.viewport} ${zoomed ? styles.zoomed : ''}`} tabIndex={0} style={height ? { height: `${height}px` } : undefined}
      aria-label={`${alt}. Double-click or Ctrl and scroll to zoom; drag to move around when zoomed${pager ? '; left and right arrow keys turn the page' : ''}.`}
      onKeyDown={onKeyDown}
      onDoubleClick={event => zoomTo(zoomed ? MIN_ZOOM : DOUBLE_CLICK_ZOOM, event.clientX, event.clientY)}
      onPointerDown={event => { if (zoomed && event.button === 0) { drag.current = { x: event.clientX, y: event.clientY, left: event.currentTarget.scrollLeft, top: event.currentTarget.scrollTop }; event.currentTarget.setPointerCapture(event.pointerId) } }}
      onPointerMove={event => { if (drag.current) { event.currentTarget.scrollLeft = drag.current.left + drag.current.x - event.clientX; event.currentTarget.scrollTop = drag.current.top + drag.current.y - event.clientY } }}
      onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}>
      <div className={styles.stage}>
        {failed || !src ? <p className={styles.message} role="alert">This image could not be loaded. <button onClick={() => { setFailed(false); setLoaded(false) }}>Retry</button></p> : <>
          {!loaded && <p className={styles.message} role="status">Loading page…</p>}
          <ProtectedImage draggable="false" src={src} alt={alt} style={imageStyle}
            onLoad={event => { setLoaded(true); setNatural({ src, width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight }) }}
            onError={handleError} />
        </>}
      </div>
    </div>

    {pager && pager.total > 0 && <nav className={styles.pager} aria-label="Page images">
      <button aria-label="Previous page image" disabled={pager.index <= 0} onClick={pager.onPrevious}>‹</button>
      <span>PAGE IMAGE {pager.index + 1} OF {pager.total}</span>
      <button aria-label="Next page image" disabled={pager.index >= pager.total - 1} onClick={pager.onNext}>›</button>
    </nav>}
  </section>
}
