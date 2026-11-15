import { useState } from 'react'
import { useArchive } from '../hooks/useArchive'
import { useUploadQueue } from '../hooks/useUploadQueue'
import { documentsApi } from '../services/documentsApi'
import { describeActiveJob, isActiveJob } from '../services/uploadQueue'
import DocumentPlaces from './DocumentPlaces'
import NewDocumentForm from './NewDocumentForm'
import { linkPlaces, sortPlaces } from '../services/places'
import PageTray from './PageTray'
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

// What happened once uploading started: retry what failed, and report text recognition.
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
    {completion.state === 'review' && <div className={styles.notice} role="status">
      <p>All images saved. Review their crop and split before starting text recognition.</p>
      {children}
    </div>}
    {completion.state === 'pending' && <p className={styles.notice} role="status">All images saved. Queuing text recognition…</p>}
    {completion.state === 'done' && <div className={styles.success} role="status">
      <p><strong>All images saved.</strong> Text recognition is queued (status: {completion.job?.status ?? 'pending'}).</p>
      {children}
    </div>}
    {completion.state === 'error' && <div className={styles.notice} role="alert">
      <p>The images are saved, but text recognition could not be queued: {completion.error.message}</p>
      <button onClick={() => queue.finish(documentId)}>Try again</button>
    </div>}
    {/* A resumed upload still needs the same crop review as new images. */}
    {allSaved && !busy && !counts.uploaded && completion.state === 'idle' && <div className={styles.notice}>
      <p>Every chosen image is already stored on this document.</p>
      <p>Review its images below before starting text recognition.</p>
    </div>}
  </>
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
  const [places, setPlaces] = useState([])
  const [placeResult, setPlaceResult] = useState(null)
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
  async function create(payload) {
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
  }

  return <div className={styles.page}>
    <p className={styles.eyebrow}>ADD TO THE ARCHIVE</p>
    <h1>New document</h1>
    <p className={styles.lead}>Describe the document and add its scanned images in reading order.</p>
    <div className={styles.workspace}>
      <section aria-label="Document details">
        {created ? <div className={styles.success} role="status">
          <p><strong>Document created:</strong> {created.reference}</p>
          {placeResult?.linked.length > 0 && <p>Places: {placeResult.linked.map(place => place.name).join(', ')}</p>}
          {!count && <>
            <p>It has no images yet.</p>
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
          submitLabel={count ? `Create document and upload ${plural(count, 'image')}` : 'Create document'} />}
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
    </div>
    {/* Keep drafts mounted while an upload or OCR job temporarily pauses editing. */}
    {pagesRequest.data?.length > 0 && <OcrReview
      documentId={id} pages={pagesRequest.data} jobStatus={jobRequest.data?.status}
      locked={activeJob || queue.busy}
      onSaved={() => { pagesRequest.retry(); jobRequest.retry() }} onStarted={jobRequest.retry} />}
  </div>
}

export default function UploadPages({ route }) {
  const [round, setRound] = useState(0)
  const id = /^[1-9]\d*$/.test(route.id ?? '') ? route.id : null
  return id ? <ExistingDocument id={id} key={id} /> : <NewDocument key={round} onReset={() => setRound(round + 1)} />
}
