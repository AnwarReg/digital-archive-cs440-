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

export default function PageImageEditor({ documentId, image, sourceUrl, initialCrop, initialSplit, initialRotation = 0, onApply, onClose, onPrevious, onNext, savedMessage, busy }) {
  const [mode, setMode] = useState(sourceUrl || image.split_id ? 'crop' : 'split')
  const [fraction, setFraction] = useState(Math.round((initialSplit ?? 0.5) * 100))
  const [box, setBox] = useState(() => percentages(initialCrop))
  const [suggestion, setSuggestion] = useState(null)
  const [dirty, setDirty] = useState(false)
  const [localRotation, setLocalRotation] = useState(initialRotation)
  const [fineAngle, setFineAngle] = useState(0)
  const [previewDimensions, setPreviewDimensions] = useState(null)
  const [rotating, setRotating] = useState(false)
  const preview = useRef(null)
  const drag = useRef(null)
  const angleDrag = useRef(null)
  const rotatedUrl = useRotatedImageUrl(sourceUrl, localRotation)
  const rotation = sourceUrl ? localRotation : image.rotation || 0
  const locked = busy || rotating
  const previewBusy = (!!sourceUrl || !!fineAngle) && !rotatedUrl
  const canStraighten = !!sourceUrl || (!image.crop_box && !image.split_id)
  const validCrop = box.right > box.left + 1 && box.bottom > box.top + 1 &&
    (box.left > 0 || box.top > 0 || box.right < 100 || box.bottom < 100)
  const previewAngle = (rotation + fineAngle + 360) % 360
  const radians = fineAngle * Math.PI / 180
  const previewScale = !fineAngle || !previewDimensions ? 1 : Math.min(1,
    previewDimensions.width / (Math.abs(previewDimensions.width * Math.cos(radians)) + Math.abs(previewDimensions.height * Math.sin(radians))),
    previewDimensions.height / (Math.abs(previewDimensions.width * Math.sin(radians)) + Math.abs(previewDimensions.height * Math.cos(radians))))
  const previewTransform = fineAngle ? { transform: `rotate(${fineAngle}deg) scale(${previewScale})` } : undefined

  function startDrag(event) {
    if (locked || previewBusy || fineAngle || mode !== 'crop') return
    const handle = event.target.dataset.handle
    if (!handle && !event.target.dataset.crop) return
    const imageElement = preview.current?.querySelector('img')
    if (!imageElement) return
    const rect = imageElement.getBoundingClientRect()
    drag.current = { handle: handle || 'move', x: event.clientX, y: event.clientY, box, width: rect.width, height: rect.height }
    event.currentTarget.setPointerCapture(event.pointerId)
    event.preventDefault()
  }

  function moveDrag(event) {
    const start = drag.current
    if (!start?.width || !start.height) return
    const dx = (event.clientX - start.x) * 100 / start.width
    const dy = (event.clientY - start.y) * 100 / start.height
    const previous = start.box
    setBox(moveCropBox(previous, start.handle, dx, dy))
    setDirty(true)
  }

  function dragAngle(event) {
    if (!angleDrag.current) return
    const { x, angle } = angleDrag.current
    setFineAngle(wrapAngle(Math.round(angle + event.clientX - x)))
  }

  async function submit(event) {
    event.preventDefault()
    if (locked || previewBusy || fineAngle) return
    let saved = false
    if (mode === 'split') saved = await onApply('split', image, fraction / 100)
    else if (validCrop) saved = await onApply('crop', image, Object.fromEntries(Object.entries(box).map(([edge, value]) => [edge, value / 100])))
    if (saved) setDirty(false)
  }

  async function turn(degrees) {
    if (locked || previewBusy) return
    if ((dirty || (sourceUrl && (image.preparation?.crop || image.preparation?.split))) &&
        !window.confirm('Rotating will discard the current crop or split adjustment. Continue?')) return
    setRotating(true)
    try {
      const next = (rotation + degrees + 360) % 360
      const saved = await onApply('rotate', image, sourceUrl ? next : degrees)
      if (saved) {
        // A new orientation changes where an old crop box or divider would land.
        if (sourceUrl) setLocalRotation(next)
        setFineAngle(0)
        setBox(full)
        setFraction(50)
        setSuggestion(null)
        setDirty(false)
      }
    } finally { setRotating(false) }
  }

  const label = image.filename || image.file?.name || 'page'
  const splitLeft = sourceUrl ? box.left + (box.right - box.left) * fraction / 100 : fraction
  return <form className={styles.editor} onSubmit={submit} aria-label={`Edit image ${label}`}>
    <div className={styles.header}>
      <strong>Adjust {label}</strong>
      <button type="button" onClick={onClose} disabled={busy || rotating}>× Close editor</button>
    </div>
    <div className={styles.rotate} aria-label="Rotate page">
      <span>Orientation: {rotation}° clockwise</span>
      <button type="button" onClick={() => turn(-90)} disabled={locked || !!fineAngle}>↶ Rotate left</button>
      <button type="button" onClick={() => turn(90)} disabled={locked || !!fineAngle}>↷ Rotate right</button>
      <button type="button" onClick={() => turn(180)} disabled={locked || !!fineAngle}>Rotate 180°</button>
    </div>
    <div className={styles.mode}>
      <label><input type="radio" name="image-edit-mode" checked={mode === 'split'} onChange={() => { setMode('split'); setDirty(true) }} disabled={locked || !!fineAngle || !!image.split_id} />Split into two pages</label>
      <label><input type="radio" name="image-edit-mode" checked={mode === 'crop'} onChange={() => { setMode('crop'); setDirty(true) }} disabled={locked || !!fineAngle} />Crop this page</label>
    </div>
    <div className={styles.preview} ref={preview} onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}>
      {sourceUrl ? rotatedUrl && <img src={rotatedUrl} alt={`Preview of ${label}`} style={previewTransform} onLoad={event => { setPreviewDimensions({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight }); setSuggestion(suggestCropFromImage(event.currentTarget)) }} />
        : <ProtectedImage src={pageImageUrl(documentId, image.id, 'full', image.image_version)} alt={`Preview of ${label}`}
          style={previewTransform}
          onLoad={event => { setPreviewDimensions({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight }); setSuggestion(suggestCropFromImage(event.currentTarget)) }} />}
      {!!fineAngle ? null : mode === 'split' ? <span className={styles.splitLine} style={{ left: `${splitLeft}%`, top: sourceUrl ? `${box.top}%` : 0, bottom: sourceUrl ? `${100 - box.bottom}%` : 0 }} aria-hidden="true" />
        : <span className={styles.cropOutline} data-crop="true" style={{ left: `${box.left}%`, top: `${box.top}%`, width: `${box.right - box.left}%`, height: `${box.bottom - box.top}%` }}>
          {['top-left', 'top-right', 'bottom-left', 'bottom-right'].map(handle => <i key={handle} className={styles[handle.replace('-', '')]} data-handle={handle} />)}
        </span>}
    </div>
    <div className={styles.straighten}>
      <span>Preview orientation: {previewAngle}° clockwise</span>
      <button type="button" className={styles.angleHandle} aria-label="Drag to rotate image" title="Drag left or right to rotate"
        disabled={locked || !canStraighten}
        style={{ transform: `rotate(${fineAngle}deg)` }}
        onPointerDown={event => { angleDrag.current = { x: event.clientX, angle: fineAngle }; event.currentTarget.setPointerCapture(event.pointerId); event.preventDefault() }}
        onPointerMove={dragAngle}
        onPointerUp={() => { angleDrag.current = null }} onPointerCancel={() => { angleDrag.current = null }}
        onKeyDown={event => {
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault()
            setFineAngle(value => wrapAngle(value + (event.key === 'ArrowRight' ? 1 : -1)))
          }
        }}>⟳</button>
      <span>Drag left or right for any angle.</span>
      <button type="button" disabled={locked || !fineAngle || previewBusy} onClick={() => turn(fineAngle)}>Save angle</button>
      {fineAngle !== 0 && <button type="button" disabled={locked} onClick={() => setFineAngle(0)}>Reset</button>}
      {!canStraighten && <span>Undo the crop or split to rotate by a custom angle.</span>}
    </div>
    {mode === 'split' ? <label className={styles.slider}>Split position: {fraction}%
      <input type="range" min="1" max="99" value={fraction} onChange={event => { setFraction(Number(event.target.value)); setDirty(true) }} disabled={locked || previewBusy || !!fineAngle || !!image.split_id} />
    </label> : <>
      {suggestion && <button type="button" disabled={locked || !!fineAngle} onClick={() => { setBox(percentages(Object.fromEntries(['left', 'top', 'right', 'bottom'].map((edge, index) => [edge, suggestion[index]])))); setDirty(true) }}>Use suggested paper crop</button>}
      <p>Drag the gold rectangle to move it; drag a corner to resize it.</p>
      <div className={styles.edges}>{Object.keys(full).map(edge => <label key={edge}>{edge}
        <input type="number" min="0" max="100" value={Math.round(box[edge])} onChange={event => { setBox(current => ({ ...current, [edge]: clamp(Number(event.target.value), 0, 100) })); setDirty(true) }} disabled={locked || !!fineAngle} />%
      </label>)}</div>
    </>}
    <p>The uploaded original stays saved. The displayed page, OCR, and PDF use the edited image.</p>
    {savedMessage && !dirty && <p role="status">{savedMessage}</p>}
    <div className={styles.actions}><button type="submit" disabled={locked || previewBusy || !!fineAngle || (mode === 'split' ? !!image.split_id : !validCrop)}>{sourceUrl ? 'Save adjustment' : mode === 'split' ? 'Create two pages' : 'Save crop'}</button></div>
    {(onPrevious || onNext) && <div className={styles.actions} aria-label="Switch image">
      <button type="button" onClick={onPrevious} disabled={locked || !onPrevious}>← Previous image</button>
      <button type="button" onClick={onNext} disabled={locked || !onNext}>Next image →</button>
    </div>}
  </form>
}
