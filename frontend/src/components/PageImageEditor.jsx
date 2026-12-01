import { useRef, useState } from 'react'
import { useRotatedImageUrl } from '../hooks/useRotatedImageUrl'
import { suggestCropFromImage } from '../services/ocrCrop'
import { moveCropBox } from '../services/cropGeometry'
import { pageImageUrl } from '../services/documentPages'
import ProtectedImage from './ProtectedImage'
import styles from './PageImageEditor.module.css'

const full = { left: 0, top: 0, right: 100, bottom: 100 }
const clamp = (value, low, high) => Math.max(low, Math.min(high, value))
const wrapAngle = angle => ((angle + 180) % 360 + 360) % 360 - 180
const percentages = crop => crop ? Object.fromEntries(Object.entries(crop).map(([edge, value]) => [edge, value * 100])) : full
const isFull = box => box.left <= 0 && box.top <= 0 && box.right >= 100 && box.bottom >= 100

// One editor to turn, straighten, trim and split a page image. Everything is saved as real images:
// each page of a split is shown, transcribed and searched on its own, and the upload is kept.
//
// A preparation is { rotation: clockwise degrees (any angle; quarter turns or a small straightening),
// crop: { left, top, right, bottom } as fractions of the turned picture, or null, split: the divider
// as a fraction of the cropped width, or null }. The page is turned first, then cropped, then split.
// - Before upload (`sourceUrl`, a local preview): every change is kept at once through `onChange`,
//   so nothing is lost by moving on or creating the document.
// - After upload: turning is saved at once through `onRotate(degrees)`, as the server rebuilds the
//   picture; the crop and split are a draft until Save calls `onApply({ crop, split })`.
export default function PageImageEditor({ documentId, image, sourceUrl, initial = null, onChange, onApply, onRotate, onClose, onPrevious, onNext, savedMessage, busy }) {
  const local = Boolean(sourceUrl)
  const alreadySplit = Boolean(image.split_id)
  const [box, setBox] = useState(() => percentages(initial?.crop))
  const [divider, setDivider] = useState(() => initial?.split == null ? null : initial.split * 100)
  const [localRotation, setLocalRotation] = useState(initial?.rotation || 0)
  // Quick repeated clicks each add a turn, even before the screen has caught up.
  const turnedTo = useRef(initial?.rotation || 0)
  const [fineAngle, setFineAngle] = useState(0)
  const [natural, setNatural] = useState(null)
  const [suggestion, setSuggestion] = useState(null)
  const [dirty, setDirty] = useState(false)
  const [rotating, setRotating] = useState(false)
  const preview = useRef(null)
  const drag = useRef(null)
  const angleDrag = useRef(null)
  const rotatedUrl = useRotatedImageUrl(sourceUrl, localRotation)
  const rotation = local ? localRotation : image.rotation || 0
  const locked = busy || rotating
  const previewLoading = local && !rotatedUrl
  // The server straightens only whole pictures; a saved crop or split must be undone first.
  const canStraighten = local || (!image.crop_box && !image.split_id)

  function preparationOf(nextBox, nextDivider, nextRotation) {
    return {
      rotation: nextRotation,
      crop: isFull(nextBox) ? null : Object.fromEntries(Object.entries(nextBox).map(([edge, value]) => [edge, value / 100])),
      split: nextDivider == null ? null : nextDivider / 100,
    }
  }
  function update(nextBox = box, nextDivider = divider, nextRotation = localRotation) {
    setBox(nextBox)
    setDivider(nextDivider)
    setDirty(true)
    if (local) onChange?.(preparationOf(nextBox, nextDivider, nextRotation))
  }

  // A turn changes where the frame and divider would land, so they start again.
  async function turn(degrees) {
    if (locked || !degrees) return
    setSuggestion(null)
    if (local) {
      const next = ((turnedTo.current + degrees) % 360 + 360) % 360
      turnedTo.current = next
      setLocalRotation(next)
      update(full, null, next)
      setFineAngle(0)
      return
    }
    setRotating(true)
    try { if (await onRotate?.(degrees)) { setBox(full); setDivider(null); setDirty(false); setFineAngle(0) } }
    finally { setRotating(false) }
  }

  // Dragging the circular handle previews a full turn without changing the saved page.
  function dragAngle(event) {
    if (!angleDrag.current) return
    setFineAngle(wrapAngle(Math.round(angleDrag.current.angle + event.clientX - angleDrag.current.x)))
  }

  function startDrag(event) {
    if (locked || fineAngle) return
    const handle = event.target.dataset.handle || (event.target.dataset.crop ? 'move' : null)
    const imageElement = preview.current?.querySelector('img')
    if (!handle || !imageElement) return
    const rect = imageElement.getBoundingClientRect()
    drag.current = { handle, x: event.clientX, y: event.clientY, box, divider, width: rect.width, height: rect.height }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    event.preventDefault()
  }
  function moveDrag(event) {
    const start = drag.current
    if (!start?.width || !start.height) return
    const dx = (event.clientX - start.x) * 100 / start.width
    const dy = (event.clientY - start.y) * 100 / start.height
    if (start.handle === 'divider') update(start.box, clamp(start.divider + dx * 100 / (start.box.right - start.box.left), 5, 95))
    else update(moveCropBox(start.box, start.handle, dx, dy), start.divider)
  }

  async function save(event) {
    event.preventDefault()
    if (locked || fineAngle) return
    if (local) return onClose()
    const preparation = preparationOf(box, divider, rotation)
    if (await onApply?.({ crop: preparation.crop, split: preparation.split })) setDirty(false)
  }

  // The preview turns immediately while the saved image changes only after Save angle.
  const radians = fineAngle * Math.PI / 180
  const fit = !fineAngle || !natural ? 1 : Math.min(1,
    natural.width / (Math.abs(natural.width * Math.cos(radians)) + Math.abs(natural.height * Math.sin(radians))),
    natural.height / (Math.abs(natural.width * Math.sin(radians)) + Math.abs(natural.height * Math.cos(radians))))
  const imageStyle = fineAngle ? { transform: `rotate(${fineAngle}deg) scale(${fit})` } : undefined
  const loaded = event => {
    setNatural({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })
    setSuggestion(suggestCropFromImage(event.currentTarget))
  }

  const label = image.filename || image.file?.name || 'page'
  const twoPages = divider != null
  const changed = !isFull(box) || twoPages || (local && localRotation !== 0)
  return <form className={styles.editor} onSubmit={save} aria-label={`Edit image ${label}`}>
    <div className={styles.header}>
      <strong>Adjust {label}</strong>
      <div className={styles.pages} role="group" aria-label="Pages in this image">
        <button type="button" aria-pressed={!twoPages} disabled={locked} onClick={() => update(box, null)}>One page</button>
        <button type="button" aria-pressed={twoPages} disabled={locked || alreadySplit} onClick={() => update(box, divider ?? 50)}>Two pages</button>
      </div>
    </div>

    <div className={styles.preview} ref={preview} onPointerDown={startDrag} onPointerMove={moveDrag}
      onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}>
      {local ? rotatedUrl && <img src={rotatedUrl} alt={`Preview of ${label}`} style={imageStyle} onLoad={loaded} />
        : <ProtectedImage src={pageImageUrl(documentId, image.id, 'full', image.image_version)} alt={`Preview of ${label}`} style={imageStyle} onLoad={loaded} />}
      {/* Use the image's transform on the whole overlay so the crop frame follows every angle. */}
      <div className={styles.cropLayer} style={imageStyle}>
        <span className={styles.cropOutline} data-crop="true" style={{ left: `${box.left}%`, top: `${box.top}%`, width: `${box.right - box.left}%`, height: `${box.bottom - box.top}%` }}>
          {['top-left', 'top-right', 'bottom-left', 'bottom-right'].map(handle => <i key={handle} className={styles[handle.replace('-', '')]} data-handle={handle} />)}
          {twoPages && <span className={styles.divider} data-handle="divider" style={{ left: `${divider}%` }} aria-hidden="true" />}
        </span>
      </div>
    </div>

    <div className={styles.turnRow}>
      <button type="button" className={styles.iconButton} aria-label="Rotate left" title="Rotate left" disabled={locked || !!fineAngle} onClick={() => turn(-90)}>↶</button>
      <button type="button" className={styles.iconButton} aria-label="Rotate right" title="Rotate right" disabled={locked || !!fineAngle} onClick={() => turn(90)}>↷</button>
      <span className={styles.angleLabel}>Rotation: {(rotation + fineAngle + 360) % 360}°</span>
      <button type="button" className={styles.angleHandle} aria-label="Drag to rotate image" title="Drag left or right to rotate the picture" disabled={locked || previewLoading || !canStraighten}
        style={{ transform: `rotate(${fineAngle}deg)` }}
        onPointerDown={event => { angleDrag.current = { x: event.clientX, angle: fineAngle }; event.currentTarget.setPointerCapture?.(event.pointerId); event.preventDefault() }}
        onPointerMove={dragAngle} onPointerUp={() => { angleDrag.current = null }} onPointerCancel={() => { angleDrag.current = null }}
        onKeyDown={event => {
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault()
            setFineAngle(value => wrapAngle(value + (event.key === 'ArrowRight' ? 1 : -1)))
          }
        }}>⟳</button>
      <span className={styles.angleHint}>Drag the icon left or right; the picture follows.</span>
      <button type="button" disabled={locked || previewLoading || !fineAngle || !canStraighten} onClick={() => turn(fineAngle)}>Save angle</button>
      {fineAngle !== 0 && <button type="button" disabled={locked} onClick={() => setFineAngle(0)}>Reset angle</button>}
    </div>

    <p className={styles.hint}>{!canStraighten ? 'To straighten this image, undo its crop or split first. '
      : ''}{twoPages ? 'Drag the gold frame to trim, and the middle line to where the pages meet.' : 'Drag the gold frame or its corners to trim the image.'}</p>
    {alreadySplit && <p className={styles.hint}>This image came from a split. To join the two images again, use Undo split.</p>}

    <div className={styles.actions}>
      {suggestion && <button type="button" disabled={locked || !!fineAngle} onClick={() => update(percentages(Object.fromEntries(['left', 'top', 'right', 'bottom'].map((edge, index) => [edge, suggestion[index]]))), divider)}>Fit to paper</button>}
      <button type="button" disabled={locked || !changed} onClick={() => {
        setSuggestion(null)
        if (local) { turnedTo.current = 0; setLocalRotation(0); update(full, null, 0) } else update(full, null)
      }}>Reset</button>
      <span className={styles.spacer} />
      {local
        ? <button type="submit" className={styles.primary} disabled={locked || !!fineAngle}>Done</button>
        : <>
          <button type="button" disabled={locked} onClick={onClose}>{dirty ? 'Cancel' : 'Close'}</button>
          <button type="submit" className={styles.primary} disabled={locked || !!fineAngle || !dirty || (isFull(box) && !twoPages)}>{twoPages ? 'Save as two pages' : 'Save crop'}</button>
        </>}
    </div>
    {local && dirty && <p className={styles.hint} role="status">Kept. It is applied when the images are uploaded.</p>}
    {!local && savedMessage && !dirty && <p className={styles.hint} role="status">{savedMessage}</p>}
    {(onPrevious || onNext) && <div className={styles.switcher} aria-label="Switch image">
      <button type="button" onClick={onPrevious} disabled={locked || !!fineAngle || !onPrevious || (!local && dirty)}>← Previous image</button>
      <button type="button" onClick={onNext} disabled={locked || !!fineAngle || !onNext || (!local && dirty)}>Next image →</button>
    </div>}
  </form>
}
