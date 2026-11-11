import { useRef, useState } from 'react'
import { suggestCropFromImage } from '../services/ocrCrop'
import { moveCropBox } from '../services/cropGeometry'
import ProtectedImage from './ProtectedImage'
import styles from './PageImageEditor.module.css'

const full = { left: 0, top: 0, right: 100, bottom: 100 }
const clamp = (value, low, high) => Math.max(low, Math.min(high, value))
const percentages = crop => crop ? Object.fromEntries(Object.entries(crop).map(([edge, value]) => [edge, value * 100])) : full

export default function PageImageEditor({ documentId, image, sourceUrl, initialCrop, initialSplit, onApply, onClose, onPrevious, onNext, savedMessage, busy }) {
  const [mode, setMode] = useState(sourceUrl || image.split_id ? 'crop' : 'split')
  const [fraction, setFraction] = useState(Math.round((initialSplit ?? 0.5) * 100))
  const [box, setBox] = useState(() => percentages(initialCrop))
  const [suggestion, setSuggestion] = useState(null)
  const [dirty, setDirty] = useState(false)
  const preview = useRef(null)
  const drag = useRef(null)
  const validCrop = box.right > box.left + 1 && box.bottom > box.top + 1 &&
    (box.left > 0 || box.top > 0 || box.right < 100 || box.bottom < 100)

  function startDrag(event) {
    if (busy || mode !== 'crop') return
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

  async function submit(event) {
    event.preventDefault()
    let saved = false
    if (mode === 'split') saved = await onApply('split', image, fraction / 100)
    else if (validCrop) saved = await onApply('crop', image, Object.fromEntries(Object.entries(box).map(([edge, value]) => [edge, value / 100])))
    if (saved) setDirty(false)
  }

  const label = image.filename || image.file?.name || 'page'
  const splitLeft = sourceUrl ? box.left + (box.right - box.left) * fraction / 100 : fraction
  return <form className={styles.editor} onSubmit={submit} aria-label={`Edit image ${label}`}>
    <div className={styles.header}>
      <strong>Adjust {label}</strong>
      <button type="button" onClick={onClose} disabled={busy}>× Close editor</button>
    </div>
    <div className={styles.mode}>
      <label><input type="radio" name="image-edit-mode" checked={mode === 'split'} onChange={() => { setMode('split'); setDirty(true) }} disabled={busy || !!image.split_id} />Split into two pages</label>
      <label><input type="radio" name="image-edit-mode" checked={mode === 'crop'} onChange={() => { setMode('crop'); setDirty(true) }} disabled={busy} />Crop this page</label>
    </div>
    <div className={styles.preview} ref={preview} onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}>
      {sourceUrl ? <img src={sourceUrl} alt={`Preview of ${label}`} onLoad={event => setSuggestion(suggestCropFromImage(event.currentTarget))} />
        : <ProtectedImage src={`/api/documents/${documentId}/images/${image.id}/file?variant=full`} alt={`Preview of ${label}`} onLoad={event => setSuggestion(suggestCropFromImage(event.currentTarget))} />}
      {mode === 'split' ? <span className={styles.splitLine} style={{ left: `${splitLeft}%`, top: sourceUrl ? `${box.top}%` : 0, bottom: sourceUrl ? `${100 - box.bottom}%` : 0 }} aria-hidden="true" />
        : <span className={styles.cropOutline} data-crop="true" style={{ left: `${box.left}%`, top: `${box.top}%`, width: `${box.right - box.left}%`, height: `${box.bottom - box.top}%` }}>
          {['top-left', 'top-right', 'bottom-left', 'bottom-right'].map(handle => <i key={handle} className={styles[handle.replace('-', '')]} data-handle={handle} />)}
        </span>}
    </div>
    {mode === 'split' ? <label className={styles.slider}>Split position: {fraction}%
      <input type="range" min="1" max="99" value={fraction} onChange={event => { setFraction(Number(event.target.value)); setDirty(true) }} disabled={busy || !!image.split_id} />
    </label> : <>
      {suggestion && <button type="button" onClick={() => { setBox(percentages(Object.fromEntries(['left', 'top', 'right', 'bottom'].map((edge, index) => [edge, suggestion[index]])))); setDirty(true) }}>Use suggested paper crop</button>}
      <p>Drag the gold rectangle to move it; drag a corner to resize it.</p>
      <div className={styles.edges}>{Object.keys(full).map(edge => <label key={edge}>{edge}
        <input type="number" min="0" max="100" value={Math.round(box[edge])} onChange={event => { setBox(current => ({ ...current, [edge]: clamp(Number(event.target.value), 0, 100) })); setDirty(true) }} disabled={busy} />%
      </label>)}</div>
    </>}
    <p>The uploaded original stays saved. The displayed page, OCR, and PDF use the edited image.</p>
    {savedMessage && !dirty && <p role="status">{savedMessage}</p>}
    <div className={styles.actions}><button type="submit" disabled={busy || (mode === 'split' ? !!image.split_id : !validCrop)}>{sourceUrl ? 'Save adjustment' : mode === 'split' ? 'Create two pages' : 'Save crop'}</button><button type="button" onClick={onClose} disabled={busy}>Close editor</button></div>
    {(onPrevious || onNext) && <div className={styles.actions} aria-label="Switch image">
      <button type="button" onClick={onPrevious} disabled={busy || !onPrevious}>← Previous image</button>
      <button type="button" onClick={onNext} disabled={busy || !onNext}>Next image →</button>
    </div>}
  </form>
}
