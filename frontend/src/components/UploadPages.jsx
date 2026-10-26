import { useState } from 'react'
import { useEffect } from 'react'
import { useArchive } from '../hooks/useArchive'
import { useUploadQueue } from '../hooks/useUploadQueue'
import { documentsApi } from '../services/documentsApi'
import { describeActiveJob, isActiveJob } from '../services/uploadQueue'
import NewDocumentForm from './NewDocumentForm'
import PageTray from './PageTray'
import DocumentLocations from './DocumentLocations'
import styles from './UploadPages.module.css'

const uploadHash = id => `#${new URLSearchParams({ view: 'upload', ...(id ? { id } : {}) })}`
const documentHash = id => `#${new URLSearchParams({ view: 'document', id })}`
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
    {completion.state === 'pending' && <p className={styles.notice} role="status">All images saved. Queuing text recognition…</p>}
    {completion.state === 'done' && <div className={styles.success} role="status">
      <p><strong>All images saved.</strong> Text recognition is queued (status: {completion.job?.status ?? 'pending'}).</p>
      {children}
    </div>}
    {completion.state === 'error' && <div className={styles.notice} role="alert">
      <p>The images are saved, but text recognition could not be queued: {completion.error.message}</p>
      <button onClick={() => queue.finish(documentId)}>Try again</button>
    </div>}
    {/* Every chosen image was already stored: queuing OCR again is the uploader's call. */}
    {allSaved && !busy && !counts.uploaded && completion.state === 'idle' && <div className={styles.notice}>
      <p>Every chosen image is already stored on this document.</p>
      <button onClick={() => queue.finish(documentId)}>Start text recognition</button>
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

function ExistingLocations({ document }) {
  const [selectedIds, setSelectedIds] = useState([])
  const [savedIds, setSavedIds] = useState([])
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => { const ids = (document.locations || []).map(location => location.id); setSelectedIds(ids); setSavedIds(ids) }, [document.id, document.locations])
  async function save() {
    setSaving(true); setNotice('')
    try {
      const current = new Set(savedIds)
      const selected = new Set(selectedIds.map(Number))
      for (const id of current) if (!selected.has(id)) await documentsApi.unlinkLocation(document.id, id)
      for (const id of selected) if (!current.has(id)) await documentsApi.linkLocation(document.id, id)
      setSavedIds([...selected])
      setNotice('Locations saved.')
    } catch (error) { setNotice(error.message) } finally { setSaving(false) }
  }
  return <div className={styles.locationManagement}>
    <DocumentLocations selectedIds={selectedIds} onChange={setSelectedIds} />
    <button type="button" className={styles.primary} disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save locations'}</button>
    {notice && <p role="status" className={styles.muted}>{notice}</p>}
  </div>
}

// One step: describe the document, arrange its images, create it, upload them in that order.
function NewDocument({ onReset }) {
  const queue = useUploadQueue()
  const [created, setCreated] = useState(null)
  const count = queue.items.length

  // With images chosen, creating the document is part of the upload run, so the tray is locked
  // from the click onwards and the images sent are exactly the ones shown at that moment.
  async function create(payload) {
    const { location_ids: locationIds = [], ...documentPayload } = payload
    const createAndLink = async () => {
      const document = await documentsApi.create(documentPayload)
      setCreated(document)
      for (const locationId of locationIds) await documentsApi.linkLocation(document.id, locationId)
      return document
    }
    if (!count) { await createAndLink(); return }
    await queue.upload(async () => {
      const document = await createAndLink()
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
          {!count && <>
            <p>It has no images yet.</p>
            <p className={styles.nextSteps}>
              <a className={styles.primaryLink} href={documentHash(created.id)}>View document →</a>
              <button onClick={onReset}>Create another document</button>
              <a href={uploadHash(created.id)}>Add images to it</a>
            </p>
          </>}
        </div> : <NewDocumentForm onSubmit={create}
          submitLabel={count ? `Create document and upload ${plural(count, 'image')}` : 'Create document'} />}
        {created && <UploadOutcome queue={queue} documentId={created.id} retryReady>
          <p className={styles.nextSteps}>
            <a className={styles.primaryLink} href={documentHash(created.id)}>View document →</a>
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
  const pagesRequest = useArchive('images', id)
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
        <ExistingLocations document={record} />
        <dl className={styles.facts}>
          <div><dt>Authors</dt><dd>{record.authors.join(', ') || 'Not recorded'}</dd></div>
          <div><dt>Subjects</dt><dd>{record.subjects.join(', ') || 'Not recorded'}</dd></div>
          <div><dt>Years</dt><dd>{[record.year_from, record.year_to].filter(year => year != null).join(' – ') || 'Not recorded'}</dd></div>
        </dl>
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
  </div>
}

export default function UploadPages({ route }) {
  const [round, setRound] = useState(0)
  const id = /^[1-9]\d*$/.test(route.id ?? '') ? route.id : null
  return id ? <ExistingDocument id={id} key={id} /> : <NewDocument key={round} onReset={() => setRound(round + 1)} />
}
