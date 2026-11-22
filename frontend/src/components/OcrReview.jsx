import { useCallback, useEffect, useRef, useState } from 'react'
import { documentsApi } from '../services/documentsApi'
import { suggestCropFromImage } from '../services/ocrCrop'
import ProtectedImage from './ProtectedImage'
import { pageImageUrl } from '../services/documentPages'
import styles from './OcrReview.module.css'

const full = () => ({ crop: [0, 0, 1, 1], split_x: null })
const percent = value => Math.round(value * 100)
const fraction = value => Math.max(0, Math.min(1, Number(value) / 100))

function PageRegion({ documentId, page, onSaved, onDirty, autoSuggest, locked }) {
  const [region, setRegion] = useState(page.ocr_region || full())
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [dimensions, setDimensions] = useState(null)
  const [suggestedCrop, setSuggestedCrop] = useState(null)
  const serverRegion = JSON.stringify(page.ocr_region)
  const seenServerRegion = useRef(serverRegion)
  // A refreshed server page may be a new object; never replace an unsaved local draft.
  useEffect(() => {
    if (seenServerRegion.current === serverRegion) return
    seenServerRegion.current = serverRegion
    if (!dirty) setRegion(page.ocr_region || full())
  }, [page.ocr_region, serverRegion, dirty])
  useEffect(() => { onDirty(page.id, dirty) }, [page.id, dirty, onDirty])

  function changeCrop(index, value) {
    setRegion(previous => {
      const crop = [...previous.crop]
      crop[index] = fraction(value)
      return { ...previous, crop }
    })
    setDirty(true)
  }

  function changeSplit(enabled) {
    setRegion(previous => ({ ...previous, split_x: enabled ? (previous.crop[0] + previous.crop[2]) / 2 : null }))
    setDirty(true)
  }

  function cancelChanges() {
    // Restore only the last saved OCR settings; the original image is untouched.
    setRegion(page.ocr_region || full())
    setDirty(false)
    setError('')
  }

  function applySuggestedCrop(crop) {
    setRegion(previous => ({ ...previous, crop,
      split_x: previous.split_x != null && crop[0] < previous.split_x && previous.split_x < crop[2]
        ? previous.split_x : null }))
    setDirty(true)
  }

  function imageLoaded(image) {
    setDimensions({ width: image.naturalWidth, height: image.naturalHeight })
    const crop = suggestCropFromImage(image)
    setSuggestedCrop(crop)
    // A new page starts with a suggested paper outline; the editor checks
    // it before saving. Existing saved choices are never silently replaced.
    if (crop && autoSuggest && !page.ocr_region && !dirty) applySuggestedCrop(crop)
  }

  async function save() {
    setSaving(true)
    setError('')
    try {
      const saved = await documentsApi.updateOcrRegion(documentId, page.id, region)
      setRegion(saved?.ocr_region || region)
      setDirty(false)
      onSaved?.()
    } catch (failure) { setError(failure.message) }
    finally { setSaving(false) }
  }

  const [left, top, right, bottom] = region.crop
  const valid = left < right && top < bottom && (region.split_x == null || (left < region.split_x && region.split_x < right))
  const suggested = dimensions && dimensions.width > dimensions.height * 1.25 && !page.ocr_region
  return <article className={styles.page}>
    <h4>Image {page.position}{page.page_label ? ` · ${page.page_label}` : ''}</h4>
    <p>{page.filename}</p>
    <div className={styles.preview}>
      <ProtectedImage src={pageImageUrl(documentId, page.id, 'full', page.image_version)}
        alt={`Review ${page.filename}`}
        onLoad={event => imageLoaded(event.currentTarget)} />
      <div className={styles.crop} style={{ left: `${percent(left)}%`, top: `${percent(top)}%`, width: `${percent(right - left)}%`, height: `${percent(bottom - top)}%` }} />
      {region.split_x != null && <div className={styles.split} style={{ left: `${percent(region.split_x)}%` }} />}
    </div>
    {suggestedCrop && <p className={styles.hint}>Suggested paper crop removes the dark background. Check the gold outline before saving. <button type="button" disabled={locked} onClick={() => applySuggestedCrop(suggestedCrop)}>Use suggested crop</button></p>}
    {suggested && region.split_x == null && <p className={styles.hint}>This looks like a two-page spread. <button type="button" disabled={locked} onClick={() => changeSplit(true)}>Try a center split</button></p>}
    {region.split_x != null && <p className={styles.hint}>OCR will read each side separately. <button type="button" disabled={locked} onClick={() => changeSplit(false)}>Remove split</button></p>}
    <p className={styles.hint}>The outline shows what OCR will read. The original scan stays intact.</p>
    <div className={styles.controls}>
      {['Left', 'Top', 'Right', 'Bottom'].map((label, index) => <label key={label}>{label} %
        <input type="number" min="0" max="100" step="1" disabled={locked} value={percent(region.crop[index])}
          onChange={event => changeCrop(index, event.target.value)} />
      </label>)}
      <label className={styles.check}><input type="checkbox" disabled={locked} checked={region.split_x != null} onChange={event => changeSplit(event.target.checked)} /> Read left and right sides separately</label>
      {region.split_x != null && <label>Divider %
        <input type="number" min="1" max="99" step="1" disabled={locked} value={percent(region.split_x)}
          onChange={event => { setRegion(previous => ({ ...previous, split_x: fraction(event.target.value) })); setDirty(true) }} />
      </label>}
    </div>
    <div className={styles.actions}>
      <button type="button" disabled={locked} onClick={() => { setRegion(full()); setDirty(true) }}>Use full image</button>
      {dirty && <button type="button" disabled={locked} onClick={cancelChanges}>Cancel changes</button>}
      <button type="button" disabled={locked || !dirty || !valid || saving} onClick={save}>{saving ? 'Saving…' : 'Save this image'}</button>
      {dirty && <span role="status">Unsaved changes</span>}
    </div>
    {!valid && <p role="alert">Crop edges must leave an area to read, and the divider must be inside it.</p>}
    {error && <p role="alert">{error}</p>}
  </article>
}

export default function OcrReview({ documentId, pages, jobStatus, locked = false, showStart = true, onDirtyChange, onSaved, onStarted }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [dirtyPages, setDirtyPages] = useState(new Set())
  const markDirty = useCallback((id, dirty) => setDirtyPages(previous => {
    if (previous.has(id) === dirty) return previous
    const next = new Set(previous)
    if (dirty) next.add(id); else next.delete(id)
    return next
  }), [])
  useEffect(() => { onDirtyChange?.(dirtyPages.size > 0) }, [dirtyPages, onDirtyChange])

  async function start() {
    setBusy(true)
    setError('')
    try {
      await documentsApi.completeUpload(documentId)
      onStarted?.()
    } catch (failure) { setError(failure.message) }
    finally { setBusy(false) }
  }

  return <section className={styles.review} aria-labelledby="ocr-review-heading">
    <h2 id="ocr-review-heading">Review images for text recognition</h2>
    <p>{showStart ? 'Trim unwanted background and choose whether each scan should be read as one image or as two sides. Save each adjustment, then start text recognition.' : 'Optionally select the area OCR should read. Save changes here before using the text recognition button above.'}</p>
    {locked && <p role="status">Image adjustments are paused while uploads or text recognition are running.</p>}
    {jobStatus === 'done' && <p>Text recognition is complete. Saving a changed crop will start a new run for that image.</p>}
    {pages.map(page => <PageRegion key={page.id} documentId={documentId} page={page} onSaved={onSaved} onDirty={markDirty} autoSuggest={showStart && !locked && jobStatus !== 'done'} locked={locked} />)}
    {showStart && jobStatus !== 'done' && <button type="button" disabled={locked || busy || dirtyPages.size > 0} onClick={start}>{busy ? 'Starting…' : 'Start text recognition'}</button>}
    {dirtyPages.size > 0 && jobStatus !== 'done' && <p role="status">Save all image adjustments before starting.</p>}
    {error && <p role="alert">{error}</p>}
  </section>
}
