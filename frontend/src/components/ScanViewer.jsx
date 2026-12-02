import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import ProtectedImage from './ProtectedImage'
import { DOUBLE_CLICK_ZOOM, MAX_ZOOM, MIN_ZOOM, anchorCorrection, centreOffset, fitSize, fractionAlong, frameHeight, fullyInside, highlightStyle, lineZoom, outlinePoints, pageShape, stepZoom, wheelZoom } from '../services/viewerZoom'
import styles from './ScanViewer.module.css'

// The scan on a dark reading table: fitted whole at 100%, zoomable to 500%, draggable when zoomed.
// `pager` = { index, total, onPrevious, onNext } adds page controls and the ←/→ keys.
// The viewer stays mounted across page turns, so full screen and keyboard focus survive them;
// only the state that belongs to one image is reset when `src` changes.
// `highlight` = [x0, y0, x1, y1] in the image's own pixels marks a region, e.g. a line of text;
// `outline` ([[x, y], ...] inside that region) draws its exact shape, such as a slanted line.
// `tall` makes the viewer 80% of the window's height on wide screens, whatever the scan's shape.
// Changing `focus` (a counter) zooms in on the highlighted region; `onShape` hears whether the
// scan is 'wide' (an open book) or 'tall' (one page), so the layout can give it room.
// The zoom bar and pager sit over the scan, so they fade out when the pointer rests or leaves
// (on devices with a mouse; see the CSS) and come back as soon as it moves over the viewer.
const TALL_SHARE = 0.8
export const CONTROLS_IDLE_MS = 2000
const TALL_MIN_WIDTH = 1101 // Matches the side-by-side breakpoint in App.module.css.

export default function ScanViewer({ src, alt, pager, highlight, outline, tall = false, focus = 0, onShape }) {
  const [zoom, setZoom] = useState(1)
  const [failed, setFailed] = useState(false)
  const [loaded, setLoaded] = useState(false)
  // The image's own size, tagged with its src. The previous page's size keeps the frame's height
  // steady while the next page loads; the fit only uses the size of the image actually shown.
  const [natural, setNatural] = useState(null)
  const [shownSrc, setShownSrc] = useState(src)
  const [controlsHidden, setControlsHidden] = useState(false)
  if (src !== shownSrc) {
    setShownSrc(src)
    setZoom(MIN_ZOOM)
    setFailed(false)
    setLoaded(false)
    setControlsHidden(false)
  }
  const [box, setBox] = useState(null)
  const [fullscreen, setFullscreen] = useState(false)
  const frame = useRef(null)
  const viewport = useRef(null)
  const drag = useRef(null)
  const dragMoved = useRef(false)
  const anchor = useRef(null)
  const zoomRef = useRef(zoom)
  const marker = useRef(null)
  const focusPending = useRef(false)
  // Event listeners outlive a render, so they read the current zoom through a ref.
  useLayoutEffect(() => { zoomRef.current = zoom }, [zoom])
  const handleError = useCallback(() => setFailed(true), [])

  // Show the controls now and hide them after a pause, unless the pointer is resting on them.
  const idleTimer = useRef(null)
  const onControls = useRef(false)
  const hideLater = useCallback(() => {
    clearTimeout(idleTimer.current)
    idleTimer.current = setTimeout(() => { if (!onControls.current) setControlsHidden(true) }, CONTROLS_IDLE_MS)
  }, [])
  const showControls = useCallback(() => { setControlsHidden(false); hideLater() }, [hideLater])
  const hideControls = useCallback(() => {
    clearTimeout(idleTimer.current)
    if (!onControls.current) setControlsHidden(true)
  }, [])
  const controlHover = {
    onPointerEnter: () => { onControls.current = true; showControls() },
    onPointerLeave: () => { onControls.current = false; showControls() },
  }
  // Each new image shows where the controls are (reset above) before they step aside.
  useEffect(() => { hideLater() }, [src, hideLater])
  useEffect(() => () => clearTimeout(idleTimer.current), [])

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

  // Bring the highlight to the middle of the viewer by scrolling the viewer only, never the page.
  const centreHighlight = useCallback(() => {
    const element = viewport.current
    if (!element || !marker.current) return
    const offset = centreOffset(element.getBoundingClientRect(), marker.current.getBoundingClientRect())
    element.scrollLeft += offset.left
    element.scrollTop += offset.top
  }, [])

  // A zoom asked for by `focus` centres the highlight once the image has its new size.
  useLayoutEffect(() => {
    if (!focusPending.current) return
    focusPending.current = false
    centreHighlight()
  }, [zoom, centreHighlight])

  // Clicking a line zooms to read it whole: close up, but with its start and end in view.
  const focusZoomRef = useRef(DOUBLE_CLICK_ZOOM)
  useLayoutEffect(() => { focusZoomRef.current = lineZoom(highlight, natural?.src === src ? natural : null, box) })
  useEffect(() => {
    if (!focus || !marker.current) return
    const target = focusZoomRef.current
    if (Math.abs(zoomRef.current - target) > 0.01) {
      focusPending.current = true
      zoomTo(target)
    } else centreHighlight()
  }, [focus, zoomTo, centreHighlight])

  // A new page starts at the top-left with no zoom in progress.
  useEffect(() => {
    anchor.current = null
    focusPending.current = false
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
        // Wide screens only: on a phone the transcript sits below and needs room too.
        tallHeight: tall && window.matchMedia(`(min-width: ${TALL_MIN_WIDTH}px)`).matches
          ? Math.round(window.innerHeight * TALL_SHARE) : null,
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    // The window can get taller or shorter without the viewer changing width.
    window.addEventListener('resize', measure)
    return () => { observer.disconnect(); window.removeEventListener('resize', measure) }
  }, [tall])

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

  // When zoomed in, follow the highlight: a line out of sight is brought to the middle.
  const highlightKey = highlight?.join(',')
  useEffect(() => {
    const element = viewport.current
    if (!highlightKey || zoomRef.current <= MIN_ZOOM || !element || !marker.current) return
    if (!fullyInside(element.getBoundingClientRect(), marker.current.getBoundingClientRect())) centreHighlight()
  }, [highlightKey, centreHighlight])

  const fitted = fitSize(natural?.src === src ? natural : null, box)
  const mark = highlight && loaded && natural?.src === src ? highlightStyle(highlight, natural) : null
  const shape = mark ? outlinePoints(outline, highlight) : null
  // Outside full screen, size the frame to the scan so only a thin edge of the table shows,
  // or, when `tall`, to most of the window so the page is the main thing on screen.
  const height = fullscreen ? null : box?.tallHeight ?? frameHeight(natural, box?.width, { padding: box?.padY ?? 0, max: box?.maxHeight })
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

  return <section ref={frame} className={`${styles.frame} ${controlsHidden ? styles.controlsHidden : ''}`} aria-label="Image viewer"
    data-controls={controlsHidden ? 'hidden' : 'shown'}
    onPointerMove={showControls} onPointerDown={showControls} onPointerLeave={hideControls} onFocus={showControls} onKeyDown={showControls}>
    <div className={styles.toolbar} role="toolbar" aria-label="Zoom" {...controlHover}>
      <button aria-label="Zoom out" disabled={zoom <= MIN_ZOOM} onClick={() => zoomTo(stepZoom(zoom, -1))}>−</button>
      <output aria-live="polite" aria-label="Zoom level">{Math.round(zoom * 100)}%</output>
      <button aria-label="Zoom in" disabled={zoom >= MAX_ZOOM} onClick={() => zoomTo(stepZoom(zoom, +1))}>+</button>
      <span className={styles.divider} aria-hidden="true" />
      <button onClick={() => { zoomTo(MIN_ZOOM); viewport.current?.scrollTo(0, 0) }}>Reset</button>
      {document.fullscreenEnabled && <button aria-label={fullscreen ? 'Exit full screen' : 'Full screen'} title={fullscreen ? 'Exit full screen' : 'Full screen'}
        onClick={() => fullscreen ? document.exitFullscreen() : frame.current?.requestFullscreen()}>{fullscreen ? '⤡' : '⤢'}</button>}
    </div>

    <div ref={viewport} className={`${styles.viewport} ${zoomed ? styles.zoomed : ''}`} tabIndex={0} style={height ? { height: `${height}px` } : undefined}
      aria-label={`${alt}. Click or Ctrl and scroll to zoom; drag to move around when zoomed${pager ? '; left and right arrow keys move between images' : ''}.`}
      onKeyDown={onKeyDown}
      onClick={event => {
        if (dragMoved.current) { dragMoved.current = false; return }
        if (!zoomed) zoomTo(DOUBLE_CLICK_ZOOM, event.clientX, event.clientY)
      }}
      onPointerDown={event => { if (zoomed && event.button === 0) { dragMoved.current = false; drag.current = { x: event.clientX, y: event.clientY, left: event.currentTarget.scrollLeft, top: event.currentTarget.scrollTop }; event.currentTarget.setPointerCapture(event.pointerId) } }}
      onPointerMove={event => { if (drag.current) { if (Math.abs(event.clientX - drag.current.x) > 4 || Math.abs(event.clientY - drag.current.y) > 4) dragMoved.current = true; event.currentTarget.scrollLeft = drag.current.left + drag.current.x - event.clientX; event.currentTarget.scrollTop = drag.current.top + drag.current.y - event.clientY } }}
      onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}>
      <div className={styles.stage}>
        {failed || !src ? <p className={styles.message} role="alert">This image could not be loaded. <button onClick={() => { setFailed(false); setLoaded(false) }}>Retry</button></p> : <>
          {!loaded && <p className={styles.message} role="status">Loading image…</p>}
          <div className={styles.page}>
            <ProtectedImage draggable="false" src={src} alt={alt} style={imageStyle}
              onLoad={event => {
                const size = { width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight }
                setLoaded(true)
                setNatural({ src, ...size })
                onShape?.(pageShape(size))
              }}
              onError={handleError} />
            {mark && <span ref={marker} className={shape ? styles.highlightShape : styles.highlight} style={mark} aria-hidden="true">
              {shape && <svg viewBox={`0 0 ${highlight[2] - highlight[0]} ${highlight[3] - highlight[1]}`} preserveAspectRatio="none">
                <polygon points={shape} />
              </svg>}
            </span>}
          </div>
        </>}
      </div>
    </div>

    {pager && pager.total > 0 && <nav className={styles.pager} aria-label="Images" {...controlHover}>
      <button aria-label="Previous image" disabled={pager.index <= 0} onClick={pager.onPrevious}>‹</button>
      <span>IMAGE {pager.index + 1} OF {pager.total}</span>
      <button aria-label="Next image" disabled={pager.index >= pager.total - 1} onClick={pager.onNext}>›</button>
    </nav>}
  </section>
}
