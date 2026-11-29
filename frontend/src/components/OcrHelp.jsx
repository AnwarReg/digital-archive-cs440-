import { useState } from 'react'
import styles from './UploadPages.module.css'

const EXAMPLE_TYPES = '.jpg,.jpeg,.png,.nef'

// Optional help for text recognition, set once when the document is created: notes, an example of
// the handwriting, and its exact text, side by side so the text can be typed line by line.
// `value` is { notes, file, text }; the new-document form validates and sends it.
export default function OcrHelp({ value, onChange, disabled = false }) {
  const set = changes => onChange({ ...value, ...changes })
  const [preview, setPreview] = useState(null)
  const [dragging, setDragging] = useState(false)

  // A local preview of a JPEG or PNG (browsers cannot show NEF files); the previous one is released.
  function choose(file) {
    if (preview) URL.revokeObjectURL(preview)
    let url = null
    if (file && /\.(jpe?g|png)$/i.test(file.name)) { try { url = URL.createObjectURL(file) } catch { url = null } }
    setPreview(url)
    set({ file })
  }
  function drop(event) {
    event.preventDefault()
    setDragging(false)
    if (!disabled && event.dataTransfer.files[0]) choose(event.dataTransfer.files[0])
  }

  return <section className={styles.ocrHelp} aria-label="Help text recognition">
    <div className={styles.trayHeading}>
      <h2>Help text recognition</h2>
      <p>Optional · set once, used whenever this document's pages are read</p>
    </div>
    <fieldset className={styles.ocrHelpGrid} disabled={disabled}>
      <label className={styles.helpPane}><span>Notes for text recognition <small>names, places, abbreviations</small></span>
        <textarea maxLength={4000} value={value.notes} onChange={event => set({ notes: event.target.value })}
          placeholder={'Letters from Cape Coast Castle, 1750s.\nNames: Melvil, Annamaboe.\nw.ch = which'} />
      </label>
      <div className={styles.helpPane}>
        <span>Example of the handwriting <small>half a page to one page</small></span>
        <div className={`${styles.exampleBox} ${dragging ? styles.dragging : ''}`}
          onDragOver={event => { event.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)} onDrop={drop}>
          {value.file && preview
            ? <div className={styles.examplePreview}><img src={preview} alt={`Example: ${value.file.name}`} /></div>
            : <div className={styles.exampleEmpty}>
              <strong>{value.file ? value.file.name : 'Drop an example image'}</strong>
              <small>{value.file ? 'NEF files cannot be previewed' : 'or choose one · JPEG, PNG, or NEF'}</small>
            </div>}
          <label className={styles.exampleChoose}>
            <input type="file" accept={EXAMPLE_TYPES} onChange={event => choose(event.target.files[0] || null)} />
          </label>
        </div>
      </div>
      <label className={styles.helpPane}><span>Its exact text <small>one line per line of writing</small></span>
        {/* No wrapping: each line in the box stays one line of the page. */}
        <textarea className={styles.exampleText} wrap="off" spellCheck={false} value={value.text}
          onChange={event => set({ text: event.target.value })} placeholder="Paste the transcription of the example here" />
      </label>
    </fieldset>
  </section>
}
