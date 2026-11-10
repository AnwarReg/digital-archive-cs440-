import { useState } from 'react'
import ProtectedImage from './ProtectedImage'
import styles from './PageImageEditor.module.css'

const initialBox = { left: 0, top: 0, right: 100, bottom: 100 }

export default function PageImageEditor({ documentId, image, onApply, onClose, busy }) {
  const [mode, setMode] = useState(image.split_id ? 'crop' : 'split')
  const [fraction, setFraction] = useState(50)
  const [box, setBox] = useState(initialBox)
  const validCrop = box.right > box.left && box.bottom > box.top &&
    (box.left > 0 || box.top > 0 || box.right < 100 || box.bottom < 100)

  function changeEdge(edge, value) {
    setBox(current => ({ ...current, [edge]: Math.max(0, Math.min(100, Number(value))) }))
  }

  function submit(event) {
    event.preventDefault()
    if (mode === 'split') onApply('split', image, fraction / 100)
    else if (validCrop) onApply('crop', image, Object.fromEntries(Object.entries(box).map(([key, value]) => [key, value / 100])))
  }

  return <form className={styles.editor} onSubmit={submit} aria-label={`Edit image ${image.filename}`}>
    <div className={styles.mode}>
      <label><input type="radio" name="image-edit-mode" checked={mode === 'split'} onChange={() => setMode('split')} disabled={busy || !!image.split_id} />Split into two pages</label>
      <label><input type="radio" name="image-edit-mode" checked={mode === 'crop'} onChange={() => setMode('crop')} disabled={busy} />Crop this page</label>
    </div>
    <div className={styles.preview}>
      <ProtectedImage src={`/api/documents/${documentId}/images/${image.id}/file?variant=full`} alt={`Preview of ${image.filename}`} />
      {mode === 'split'
        ? <span className={styles.splitLine} style={{ left: `${fraction}%` }} aria-hidden="true" />
        : <span className={styles.cropOutline} style={{ left: `${box.left}%`, top: `${box.top}%`, width: `${box.right - box.left}%`, height: `${box.bottom - box.top}%` }} aria-hidden="true" />}
    </div>
    {mode === 'split' ? <label className={styles.slider}>Split position: {fraction}%
      <input type="range" min="1" max="99" value={fraction} onChange={event => setFraction(Number(event.target.value))} disabled={busy || !!image.split_id} />
    </label> : <div className={styles.edges}>{Object.keys(initialBox).map(edge => <label key={edge}>{edge}
      <input type="number" min="0" max="100" value={box[edge]} onChange={event => changeEdge(edge, event.target.value)} disabled={busy} />%
    </label>)}</div>}
    <p>The uploaded original stays saved. The displayed page, OCR, and PDF will use the edited image.</p>
    <div className={styles.actions}><button type="submit" disabled={busy || (mode === 'split' ? !!image.split_id : !validCrop)}>{mode === 'split' ? 'Create two pages' : 'Save crop'}</button><button type="button" onClick={onClose} disabled={busy}>Cancel</button></div>
  </form>
}
