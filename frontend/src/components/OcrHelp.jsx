import { useEffect, useState } from 'react'
import { ocrExamplesApi } from '../services/ocrExamplesApi'
import ProtectedImage from './ProtectedImage'
import styles from './UploadPages.module.css'

const EXAMPLE_TYPES = '.jpg,.jpeg,.png,.nef'

// Optional help for text recognition, set once when the document is created: notes, and an example
// of the handwriting, either chosen from the example library (pages editors marked as verified, and
// earlier uploads) or uploaded here with its exact text, which also adds it to the library.
// `value` is { notes, mode: 'library' | 'upload', exampleId, file, text }; the form checks and sends it.
export default function OcrHelp({ value, onChange, disabled = false }) {
  const set = changes => onChange({ ...value, ...changes })
  const [examples, setExamples] = useState(null)
  const [query, setQuery] = useState('')
  const [preview, setPreview] = useState(null)
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    ocrExamplesApi.list({ signal: controller.signal }).then(list => setExamples(Array.isArray(list) ? list : [])).catch(() => setExamples([]))
    return () => controller.abort()
  }, [])
  // With nothing in the library yet, uploading is the only way to give an example.
  const library = examples !== null && examples.length > 0
  const mode = library ? value.mode : 'upload'
  const chosen = examples?.find(example => example.id === value.exampleId) || null
  const typed = query.trim().toLowerCase()
  const shown = (examples || []).filter(example => !typed
    || `${example.name} ${example.source_reference || ''}`.toLowerCase().includes(typed))

  // A local preview of a JPEG or PNG (browsers cannot show NEF files); the previous one is released.
  function chooseFile(file) {
    if (preview) URL.revokeObjectURL(preview)
    let url = null
    if (file && /\.(jpe?g|png)$/i.test(file.name)) { try { url = URL.createObjectURL(file) } catch { url = null } }
    setPreview(url)
    set({ file })
  }
  function drop(event) {
    event.preventDefault()
    setDragging(false)
    if (!disabled && event.dataTransfer.files[0]) chooseFile(event.dataTransfer.files[0])
  }

  return <section className={styles.ocrHelp} aria-label="Help text recognition">
    <div className={styles.trayHeading}>
      <h2>Help text recognition</h2>
      <p>Optional · set once, used whenever this archive's images are read</p>
    </div>
    <fieldset className={styles.ocrHelpGrid} disabled={disabled}>
      <label className={styles.helpPane}><span>Notes for text recognition <small>names, places, abbreviations</small></span>
        <textarea maxLength={4000} value={value.notes} onChange={event => set({ notes: event.target.value })}
          placeholder={'Letters from Cape Coast Castle, 1750s.\nNames: Melvil, Annamaboe.\nw.ch = which'} />
      </label>

      <div className={styles.helpPane}>
        <div className={styles.exampleHeading}>
          <span>Example of the handwriting</span>
          {library && <div className={styles.exampleMode} role="group" aria-label="Where the example comes from">
            <button type="button" aria-pressed={mode === 'library'} onClick={() => set({ mode: 'library' })}>Choose from examples</button>
            <button type="button" aria-pressed={mode === 'upload'} onClick={() => set({ mode: 'upload' })}>Upload new</button>
          </div>}
        </div>
        {mode === 'library'
          ? <div className={styles.exampleBox}>
            <input type="search" className={styles.exampleSearch} value={query} onChange={event => setQuery(event.target.value)}
              placeholder="Search examples by name or archive" aria-label="Search examples" />
            <ul className={styles.exampleList} aria-label="Examples">
              {shown.map(example => <li key={example.id}>
                <button type="button" aria-pressed={example.id === value.exampleId}
                  onClick={() => set({ exampleId: example.id === value.exampleId ? null : example.id })}>
                  <ProtectedImage src={ocrExamplesApi.imageUrl(example.id)} alt="" loading="lazy" />
                  <span><b>{example.name}</b><small>{example.source_reference ? `From ${example.source_reference}` : 'Uploaded'}{example.document_count ? ` · used by ${example.document_count}` : ''}</small></span>
                </button>
              </li>)}
              {shown.length === 0 && <li className={styles.exampleNone}>No example matches “{query}”.</li>}
            </ul>
          </div>
          : <div className={`${styles.exampleBox} ${dragging ? styles.dragging : ''}`}
            onDragOver={event => { event.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)} onDrop={drop}>
            {value.file && preview
              ? <div className={styles.examplePreview}><img src={preview} alt={`Example: ${value.file.name}`} /></div>
              : <div className={styles.exampleEmpty}>
                <strong>{value.file ? value.file.name : 'Drop an example image'}</strong>
                <small>{value.file ? 'NEF files cannot be previewed' : 'or choose one · JPEG, PNG, or NEF · half a page to one page'}</small>
              </div>}
            <label className={styles.exampleChoose}>
              <input type="file" accept={EXAMPLE_TYPES} onChange={event => chooseFile(event.target.files[0] || null)} />
            </label>
          </div>}
      </div>

      {mode === 'library'
        ? <div className={styles.helpPane}>
          <span>Chosen example <small>{chosen ? 'its exact text' : 'none: the shared example pages are used'}</small></span>
          {chosen
            ? <div className={styles.chosenExample}>
              <div className={styles.examplePreview}><ProtectedImage src={ocrExamplesApi.imageUrl(chosen.id)} alt={`Example: ${chosen.name}`} /></div>
              <pre className={styles.chosenText}>{chosen.text}</pre>
            </div>
            : <p className={styles.exampleHint}>Pick an example in the same hand as this archive. Images become examples when an editor ticks “Verified” on a transcript in Edit archives.</p>}
        </div>
        : <label className={styles.helpPane}><span>Its exact text <small>one line per line of writing · added to the examples</small></span>
          {/* No wrapping: each line in the box stays one line of the page. */}
          <textarea className={styles.exampleText} wrap="off" spellCheck={false} value={value.text}
            onChange={event => set({ text: event.target.value })} placeholder="Paste the transcription of the example here" />
        </label>}
    </fieldset>
  </section>
}
