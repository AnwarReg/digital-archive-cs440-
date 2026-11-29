import { useRef, useState } from 'react'
import { useArchive } from '../hooks/useArchive'
import { useUploadQueue } from '../hooks/useUploadQueue'
import { documentsApi } from '../services/documentsApi'
import { uploadOcrExample } from '../services/uploadApi'
import { describeActiveJob, isActiveJob } from '../services/uploadQueue'
import DocumentPlaces from './DocumentPlaces'
import NewDocumentForm from './NewDocumentForm'
import OcrHelp from './OcrHelp'
import { linkPlaces, sortPlaces } from '../services/places'
import PageTray from './PageTray'
import PageImageEditor from './PageImageEditor'
import ProtectedImage from './ProtectedImage'
import OcrReview from './OcrReview'
import styles from './UploadPages.module.css'

const uploadHash = id => `#${new URLSearchParams({ view: 'upload', ...(id ? { id } : {}) })}`
// Documents are read on the public site; this page lives in the editor area.
const documentHash = id => `/#${new URLSearchParams({ view: 'document', id })}`
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`

function Notice({ request, children }) {
  if (request?.loading) return <p className={styles.notice} role="status">Reading the archive…</p>
  if (request?.error) return <div className={styles.notice} role="alert">
    <p>{request.error.message}</p>
    {request.error.status !== 404 && <button onClick={request.retry}>Try again</button>}
  </div>
  return children ? <div className={styles.notice} role="alert">{children}</div> : null
}

// What happened once uploading started: retry failed files and direct editors to page preparation.
// `retryReady` offers to start again when the run stopped before any image was sent (for example,
// the document was created but the server could not list its images), keeping the chosen order.
function UploadOutcome({ queue, documentId, retryReady = false, children }) {
  const { counts, completion, busy, items } = queue
  const allSaved = items.length > 0 && (counts.uploaded || 0) + (counts.existing || 0) === items.length
  return <>
    {queue.error && !busy && <div className={styles.notice} role="alert">
      <p>{queue.error.message}</p>
      {retryReady && counts.ready > 0 && <button onClick={() => queue.upload(documentId)}>Try again: upload {plural(counts.ready, 'image')}</button>}
    </div>}
    {counts.failed > 0 && !busy && <div className={styles.notice} role="alert">
      <p>{plural(counts.failed, 'image')} did not upload. The others are saved.</p>
      <button onClick={() => queue.retryFailed(documentId)}>Retry {counts.failed} failed</button>
    </div>}
    {completion.state === 'saved' && <div className={styles.success} role="status">
      <p><strong>All images saved.</strong> Review the resulting pages below. You can adjust them and start text recognition on this screen.</p>
      <button type="button" onClick={() => document.getElementById('upload-page-review')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })}>
        Review saved pages and start text recognition ↓
      </button>
      {children}
    </div>}
    {/* Existing uploads can be reviewed without starting recognition prematurely. */}
    {allSaved && !busy && !counts.uploaded && completion.state === 'idle' && <div className={styles.notice}>
      <p>Every chosen image is already stored on this document.</p>
      <p>Review the resulting pages below before starting text recognition.</p>
    </div>}
  </>
}

function StoredPagePreparation({ documentId, disabled = false }) {
  const [refresh, setRefresh] = useState(0)
  const [editing, setEditing] = useState(null)
  const [savedEdit, setSavedEdit] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [ocrDirty, setOcrDirty] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const pagesRequest = useArchive('images', documentId, refresh, { retainData: true })
  const jobRequest = useArchive('ocrJob', documentId, refresh)
  const pages = pagesRequest.data || []
  const processing = disabled || jobRequest.data?.status === 'processing' || ocrDirty
  const active = isActiveJob(jobRequest.data)

  // Keep the OCR choice beside the review heading; full-size split pages can
  // make a control after the final page several screens away.
  const recognitionAction = pages.length > 0 && !active && !jobRequest.loading && <div className={styles.startRecognition}>
    <p>When every displayed page looks right, start text recognition. This uses the external OCR API.</p>
    <button type="button" disabled={busy || disabled || editing !== null || ocrDirty} onClick={start}>Start text recognition</button>
  </div>

  async function apply(kind, page, value) {
    setBusy(true); setError('')
    try {
      const result = kind === 'crop'
        ? await documentsApi.cropImage(documentId, page.id, value)
        : await documentsApi.splitImage(documentId, page.id, value)
      const nextId = kind === 'split' ? result[0].id : page.id
      setEditing(nextId)
      setSavedEdit({ id: nextId, message: kind === 'split' ? 'Split saved. Review the two pages, then continue.' : 'Crop saved. Continue here or switch to another page.' })
      setRefresh(current => current + 1)
      return true
    } catch (failure) { setError(failure.message); return false } finally { setBusy(false) }
  }

  async function undo(kind, page) {
    if (!window.confirm(`Undo this ${kind}? OCR for the changed pages will need to run again.`)) return
    setBusy(true); setError('')
    try {
      if (kind === 'crop') await documentsApi.undoCrop(documentId, page.id)
      else await documentsApi.undoSplit(documentId, page.id)
      setRefresh(current => current + 1)
    } catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }

  async function start() {
    setBusy(true); setError('')
    try { await documentsApi.completeUpload(documentId); setRefresh(current => current + 1) }
    catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }

  return <section id="upload-page-review" className={styles.preparation} aria-label="Prepare uploaded pages">
    <h2>Review uploaded pages</h2>
    <p>These are the images readers and the searchable PDF will use. Adjust any page, including NEF images decoded by the server, before starting text recognition.</p>
    {recognitionAction}
    {pagesRequest.loading ? <p>Loading pages…</p> : pagesRequest.error ? <p role="alert">{pagesRequest.error.message}</p> : pages.map((page, index) => <div key={page.id} className={styles.preparedPage}>
      <figure><ProtectedImage src={`/api/documents/${documentId}/images/${page.id}/file?variant=full`} alt={`Final page ${page.filename}`} /><figcaption>{page.position}. {page.filename}</figcaption></figure>
      <button type="button" disabled={busy || processing} onClick={() => setEditing(current => current === page.id ? null : page.id)}>Crop / split</button>
      {page.crop_box && JSON.stringify(page.crop_box) !== JSON.stringify(page.crop_base_box) && <button type="button" disabled={busy || processing} onClick={() => undo('crop', page)}>Undo crop</button>}
      {page.split_id && pages.filter(other => other.split_id === page.split_id).length === 2 && <button type="button" disabled={busy || processing} onClick={() => undo('split', page)}>Undo split</button>}
      {editing === page.id && <PageImageEditor key={`${page.id}:${page.image_key}`} documentId={documentId} image={page} onApply={apply} onClose={() => setEditing(null)}
        savedMessage={savedEdit?.id === page.id ? savedEdit.message : null}
        onPrevious={index > 0 ? () => setEditing(pages[index - 1].id) : null}
        onNext={index < pages.length - 1 ? () => setEditing(pages[index + 1].id) : null} busy={busy || ocrDirty} />}
    </div>)}
    {pages.length > 0 && <details className={styles.ocrAdvanced} onToggle={event => setAdvancedOpen(event.currentTarget.open)}>
      {/* Keep unsaved OCR choices mounted; closed panels need no extra image requests. */}
      <summary onClick={event => { if (advancedOpen && ocrDirty) event.preventDefault() }}>
        Advanced OCR selection (optional)
      </summary>
      {advancedOpen && <OcrReview documentId={documentId} pages={pages} jobStatus={jobRequest.data?.status}
        locked={disabled || busy || active} showStart={false} onDirtyChange={setOcrDirty}
        onSaved={() => setRefresh(current => current + 1)} />
      }
    </details>}
    {active && <p role="status">Text recognition is {jobRequest.data.status}.</p>}
    {error && <p role="alert">{error}</p>}
  </section>
}

function ExistingDocumentPicker() {
  const request = useArchive('list', { page: 1, page_size: 100, sort: 'reference' })
  const documents = request.data?.items
  return <section className={styles.picker} aria-labelledby="existing-heading">
    <h2 id="existing-heading">Add images to an existing document</h2>
    {!documents ? <Notice request={request} /> : documents.length === 0
      ? <p className={styles.muted}>No documents yet. Create the first one above.</p>
      : <label className={styles.field}><span>Document</span>
        <select defaultValue="" onChange={event => { window.location.hash = uploadHash(event.target.value) }}>
          <option value="" disabled>Select a document…</option>
          {documents.map(document => <option key={document.id} value={document.id}>{document.reference}</option>)}
        </select>
        {request.data.total > documents.length && <small>Showing the first {documents.length} of {request.data.total} documents by reference.</small>}
      </label>}
  </section>
}

// One step: describe the document, arrange its images, create it, upload them in that order.
function NewDocument({ onReset }) {
  const queue = useUploadQueue()
  const [created, setCreated] = useState(null)
  // A new example already added to the library, so a retry after a failed create does not add it twice.
  const addedExample = useRef(null)
  const [duplicate, setDuplicate] = useState(null)
  const [usingExisting, setUsingExisting] = useState(false)
  const [places, setPlaces] = useState([])
  const [placeResult, setPlaceResult] = useState(null)
  const [ocrHelp, setOcrHelp] = useState({ notes: '', mode: 'library', exampleId: null, file: null, text: '' })
  const [creating, setCreating] = useState(false)
  const [footer, setFooter] = useState(null)
  const count = queue.items.length

  // Places can only be linked once the document exists; a failure never undoes the document.
  async function linkChosen(document) {
    if (places.length) setPlaceResult(await linkPlaces(document.id, places))
  }
  async function retryPlaces() {
    const retried = await linkPlaces(created.id, placeResult.failed.map(failure => failure.place))
    setPlaceResult({ linked: sortPlaces([...placeResult.linked, ...retried.linked]), failed: retried.failed })
  }

  // With images chosen, creating the document is part of the upload run, so the tray is locked
  // from the click onwards and the images sent are exactly the ones shown at that moment.
  // A new example goes into the example library first; the document is created already linked to it.
  async function addExample(payload, example) {
    if (!example) return payload
    const same = addedExample.current?.file === example.file && addedExample.current?.text === example.text
    if (!same) addedExample.current = { ...example, id: (await uploadOcrExample({ ...example, name: `${payload.reference} example` })).id }
    return { ...payload, ocr_example_id: addedExample.current.id }
  }

  async function create(payload, { example = null } = {}) {
    setDuplicate(null)
    setCreating(true)
    try {
      payload = await addExample(payload, example)
      if (!count) {
        const document = await documentsApi.create(payload)
        setCreated(document)
        return linkChosen(document)
      }
      await queue.upload(async () => {
        const document = await documentsApi.create(payload)
        setCreated(document)
        await linkChosen(document)
        return document.id
      })
    } catch (failure) {
      // A duplicate reference can be an older document that is outside the current view.
      // Offer its exact record so the selected images can be added without choosing them again.
      if (failure.status === 409) {
        try {
          const result = await documentsApi.list({ q: payload.reference, page: 1, page_size: 100 })
          setDuplicate(result.items.find(item => item.reference === payload.reference) || null)
        } catch { setDuplicate(null) }
      }
      setCreating(false)
      throw failure
    }
  }

  async function addToDuplicate() {
    if (!duplicate) return
    const document = duplicate
    setDuplicate(null)
    setUsingExisting(true)
    setCreated(document)
    await linkChosen(document)
    if (count) await queue.upload(document.id)
  }

  return <div className={styles.page}>
    <p className={styles.eyebrow}>ADD TO THE ARCHIVE</p>
    <h1>New document</h1>
    <p className={styles.lead}>Describe the document and add its scanned images in reading order.</p>
    <div className={styles.workspace}>
      <section aria-label="Document details">
        {created ? <div className={styles.success} role="status">
          <p><strong>{usingExisting ? 'Existing document:' : 'Document created:'}</strong> {created.reference}</p>
          {placeResult?.linked.length > 0 && <p>Places: {placeResult.linked.map(place => place.name).join(', ')}</p>}
          {!count && <>
            <p>{usingExisting ? 'You can add more images to this document.' : 'It has no images yet.'}</p>
            <p className={styles.nextSteps}>
              <a className={styles.primaryLink} href={documentHash(created.id)}>View document →</a>
              <button onClick={onReset}>Create another document</button>
              <a href={uploadHash(created.id)}>Add images to it</a>
            </p>
          </>}
        </div> : <NewDocumentForm onSubmit={create}
          places={places}
          onAddPlace={place => setPlaces(current => sortPlaces([...current, place]))}
          onRemovePlace={place => setPlaces(current => current.filter(chosen => chosen.id !== place.id))}
          ocrHelp={ocrHelp} footer={footer}
          submitLabel={count ? `Create document and upload ${plural(count, 'image')}` : 'Create document'} />}
        {duplicate && !created && <div className={styles.notice} role="status">
          <p><strong>{duplicate.reference}</strong> is already in the archive. {count ? `You can add the selected ${plural(count, 'image')} to it.` : 'Open it to add images.'}</p>
          <button type="button" onClick={addToDuplicate}>{count ? `Add ${plural(count, 'image')} to existing document` : 'Open existing document'}</button>
        </div>}
        {placeResult?.failed.length > 0 && <div className={styles.notice} role="alert">
          <p>{plural(placeResult.failed.length, 'place')} could not be linked: {placeResult.failed.map(failure => failure.place.name).join(', ')}. {placeResult.failed[0].message}</p>
          <button onClick={retryPlaces}>Retry linking</button>
        </div>}
        {created && <UploadOutcome queue={queue} documentId={created.id} retryReady>
          <p className={styles.nextSteps}>
            <a className={styles.primaryLink} href={uploadHash(created.id)}>Review images →</a>
            <button onClick={onReset}>Create another document</button>
            <a href={uploadHash(created.id)}>Add more images</a>
          </p>
        </UploadOutcome>}
      </section>
      <PageTray queue={queue} />
      {!created && <div className={styles.wide}>
        <OcrHelp value={ocrHelp} onChange={setOcrHelp} disabled={creating} />
        {/* The new-document form puts its error and Create button here, after everything to fill in. */}
        <div ref={setFooter} className={styles.createEnd} />
      </div>}
      {created && queue.completion.state === 'saved' && <StoredPagePreparation documentId={created.id} />}
    </div>
    <ExistingDocumentPicker />
  </div>
}

function ExistingDocument({ id }) {
  const documentRequest = useArchive('get', id)
  // Saving one image refreshes the list without unmounting drafts on the other images.
  const pagesRequest = useArchive('images', id, 0, { retainData: true })
  const jobRequest = useArchive('ocrJob', id)
  const queue = useUploadQueue({ onSettled: () => { pagesRequest.retry(); jobRequest.retry() } })
  const record = documentRequest.data
  if (!record) return <div className={styles.page}><a href={uploadHash()}>← Back to add documents</a><Notice request={documentRequest} /></div>
  const ready = queue.counts.ready || 0
  // Images added while OCR is pending or processing would not be part of that job.
  const activeJob = isActiveJob(jobRequest.data)

  return <div className={styles.page}>
    <a href={uploadHash()}>← Back to add documents</a>
    <p className={styles.eyebrow}>ADD IMAGES</p>
    <h1>{record.reference}</h1>
    <p className={styles.lead}>{pagesRequest.data
      ? `This document has ${plural(pagesRequest.data.length, 'image')} stored. New images are added after them, in the order shown.`
      : pagesRequest.error ? 'Stored images could not be counted.' : 'Counting stored images…'}</p>
    <div className={styles.workspace}>
      <section aria-label="Upload">
        <dl className={styles.facts}>
          <div><dt>Authors</dt><dd>{record.authors.join(', ') || 'Not recorded'}</dd></div>
          <div><dt>Subjects</dt><dd>{record.subjects.join(', ') || 'Not recorded'}</dd></div>
          <div><dt>Years</dt><dd>{[record.year_from, record.year_to].filter(year => year != null).join(' – ') || 'Not recorded'}</dd></div>
        </dl>
        <DocumentPlaces documentId={id} initial={record.locations ?? []} />
        {activeJob && !queue.busy && queue.completion.state === 'idle' && <div className={styles.notice} role="status">
          <p>{describeActiveJob(jobRequest.data)}</p>
          <button onClick={jobRequest.retry}>Check again</button>
        </div>}
        {ready > 0 && queue.editable && <button className={styles.primary} disabled={activeJob} onClick={() => queue.upload(id)}>Upload {plural(ready, 'image')}</button>}
        <UploadOutcome queue={queue} documentId={id}>
          <p className={styles.nextSteps}>
            <a className={styles.primaryLink} href={documentHash(id)}>View document →</a>
            <button onClick={queue.clear}>Add more images</button>
          </p>
        </UploadOutcome>
      </section>
      <PageTray queue={queue} heading="New images" />
      {(pagesRequest.data?.length > 0 || queue.completion.state === 'saved') && <StoredPagePreparation
        key={`${id}-${queue.completion.state}-${queue.counts.uploaded || 0}`} documentId={id} disabled={queue.busy} />}
    </div>
  </div>
}

export default function UploadPages({ route }) {
  const [round, setRound] = useState(0)
  const id = /^[1-9]\d*$/.test(route.id ?? '') ? route.id : null
  return id ? <ExistingDocument id={id} key={id} /> : <NewDocument key={round} onReset={() => setRound(round + 1)} />
}
