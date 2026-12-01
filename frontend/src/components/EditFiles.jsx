import { useEffect, useRef, useState } from 'react'
import { useArchive } from '../hooks/useArchive'
import { useUploadQueue } from '../hooks/useUploadQueue'
import { navigateWithoutWarning, useLeaveWarning } from '../hooks/useLeaveWarning'
import { documentsApi } from '../services/documentsApi'
import { parseLines } from '../services/documentForm'
import { orderPages, pageImageUrl } from '../services/documentPages'
import { ocrStatusLabel } from '../services/ocrStatus'
import ProtectedImage from './ProtectedImage'
import PageImageEditor from './PageImageEditor'
import { applyPagePreparation } from '../services/pagePreparation'
import TranscriptEditor from './TranscriptEditor'
import DocumentPlaces from './DocumentPlaces'
import PageTray from './PageTray'
import EditorPageHeading from './EditorPageHeading'
import styles from './EditFiles.module.css'

const emptyForm = { reference: '', authors: '', subjects: '', year_from: '', year_to: '' }

export default function EditFiles({ route }) {
  const [query, setQuery] = useState(route.q || '')
  const [search, setSearch] = useState(route.q || '')
  const [pageNumber, setPageNumber] = useState(1)
  const [refresh, setRefresh] = useState(0)
  const listing = useArchive('list', { q: search, page: pageNumber, page_size: 10 }, refresh)
  const id = /^[1-9]\d*$/.test(route.id ?? '') ? route.id : null
  const recordRequest = useArchive('get', id, refresh)
  const pagesRequest = useArchive('images', id, refresh)
  const jobRequest = useArchive('ocrJob', id, refresh)
  const pageUpload = useUploadQueue({ onSettled: () => { pagesRequest.retry(); jobRequest.retry() } })
  const record = recordRequest.data
  const [formDraft, setFormDraft] = useState(null)
  const form = formDraft && formDraft.documentId === record?.id
    ? formDraft.values
    : record
      ? { reference: record.reference, authors: record.authors.join('\n'), subjects: record.subjects.join('\n'), year_from: record.year_from ?? '', year_to: record.year_to ?? '' }
      : emptyForm
  const [notice, setNotice] = useState(null)
  const [listNotice, setListNotice] = useState(null)
  const [listBusyId, setListBusyId] = useState(null)
  const [pageNotice, setPageNotice] = useState(null)
  // What the work area shows for the selected page: its transcript or the image editor.
  const [tool, setTool] = useState('text')
  const panel = useRef(null)
  const [savedImageEdit, setSavedImageEdit] = useState(null)
  const [busy, setBusy] = useState(false)
  const ocrJobWasActive = useRef(false)
  const [pageLabels, setPageLabels] = useState({})
  const [labelStatuses, setLabelStatuses] = useState({})
  const labelSavePromises = useRef(new Map())
  const savedPageLabels = useRef(new Map())
  const [pageOrder, setPageOrder] = useState(null)
  const [draggingPageId, setDraggingPageId] = useState(null)
  const [dropTargetPageId, setDropTargetPageId] = useState(null)
  const draggingPageRef = useRef(null)
  const [selectedId, setSelectedId] = useState(null)
  const [transcriptDirty, setTranscriptDirty] = useState(false)
  const [transcriptSaving, setTranscriptSaving] = useState(false)
  const [pageOverrides, setPageOverrides] = useState({})
  const [deletingId, setDeletingId] = useState(null)
  const [addingPages, setAddingPages] = useState(false)
  const mutationPending = useRef(false)
  useLeaveWarning(transcriptDirty || busy)
  const pages = pagesRequest.data ? orderPages(pagesRequest.data.filter(image => pageOverrides[image.id] !== null).map(image => ({ ...image, ...pageOverrides[image.id] }))) : []
  const orderKey = pages.map(image => `${image.id}:${image.position}`).join('|')
  const orderedPages = pageOrder?.key === orderKey
    ? pageOrder.ids.map(imageId => pages.find(image => image.id === imageId)).filter(Boolean)
    : pages
  const selectedPage = orderedPages.find(image => image.id === selectedId) || orderedPages[0]
  function selectPage(imageId) {
    if (transcriptSaving || busy) return
    if (imageId === selectedPage?.id) return
    if (transcriptDirty && !window.confirm('Discard unsaved transcript changes and open another image?')) return
    setTranscriptDirty(false); setSelectedId(imageId)
    // The strip stays in view; bring the work area back to the top if it was scrolled past.
    const top = panel.current?.getBoundingClientRect().top
    if (top != null && top < 0) panel.current.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
  }
  const savedOrder = pages.map(image => image.id)
  const orderChanged = orderedPages.length === pages.length && orderedPages.some((image, index) => image.id !== savedOrder[index])
  const currentOcrActive = ['pending', 'processing'].includes(jobRequest.data?.status)
  const ocrActive = currentOcrActive || ((jobRequest.loading || jobRequest.error) && ocrJobWasActive.current)
  const ocrProcessing = jobRequest.data?.status === 'processing' || ((jobRequest.loading || jobRequest.error) && ocrJobWasActive.current)
  const needsRecognition = pages.some(page => page.ocr_text == null) || !jobRequest.data || ['failed', 'cancelled'].includes(jobRequest.data.status)
  const savedLabelFor = image => savedPageLabels.current.has(image.id)
    ? savedPageLabels.current.get(image.id)
    : image.page_label ?? null
  const hasUnsavedLabels = Object.values(labelStatuses).some(status => status === 'Saving…' || status === 'Save failed' || status.startsWith('Unsaved'))
  const labelSavePending = Object.values(labelStatuses).some(status => status === 'Saving…' || status === 'Save failed' || status.startsWith('Unsaved'))
  const displayPageLabel = image => pageLabels[image.id]?.trim() || image.page_label || String(orderedPages.indexOf(image) + 1)

  useEffect(() => {
    for (const image of pagesRequest.data ?? []) savedPageLabels.current.set(image.id, image.page_label ?? null)
  }, [pagesRequest.data])
  useEffect(() => {
    const status = jobRequest.data?.status
    if (['pending', 'processing'].includes(status)) ocrJobWasActive.current = true
    else if (!jobRequest.loading && !jobRequest.error) ocrJobWasActive.current = false
    if (!id || jobRequest.loading || !ocrJobWasActive.current) return undefined
    const timer = window.setInterval(jobRequest.retry, 3000)
    return () => window.clearInterval(timer)
  }, [id, jobRequest.loading, jobRequest.data?.status, jobRequest.error, jobRequest.retry])
  useEffect(() => {
    // The OCR worker updates page text separately from the job status response.
    if (jobRequest.data?.status === 'done') pagesRequest.retry()
  }, [jobRequest.data?.status, pagesRequest.retry])
  useEffect(() => {
    if (!['saved', 'adjustment-failed'].includes(pageUpload.completion.state)) return
    pageUpload.resetCompleted()
    if (pageUpload.completion.state === 'saved') setAddingPages(false)
  }, [pageUpload.completion.state])

  async function save(event) {
    event.preventDefault()
    if (transcriptDirty || busy) return
    setBusy(true); setNotice(null)
    try {
      await documentsApi.update(id, { reference: form.reference, authors: parseLines(form.authors), subjects: parseLines(form.subjects), year_from: form.year_from === '' ? null : Number(form.year_from), year_to: form.year_to === '' ? null : Number(form.year_to) })
      setFormDraft(null); setNotice({ kind: 'success', text: 'Metadata saved.' }); setRefresh(value => value + 1)
    } catch (error) { setNotice({ kind: 'error', text: error.message }) } finally { setBusy(false) }
  }
  function updateForm(patch) {
    if (!record) return
    setFormDraft({ documentId: record.id, values: { ...form, ...patch } })
  }
  async function removePage(image) {
    if (busy || pageUpload.busy || mutationPending.current || transcriptDirty || labelSavePending || ocrActive) return
    if (!window.confirm(`Delete image ${displayPageLabel(image)} from “${record.reference}”? This cannot be undone. This can queue OCR/PDF processing, rebuild the searchable PDF, and rerun OCR if saved text cannot be reused.`)) return
    mutationPending.current = true; setDeletingId(image.id); setBusy(true); setPageNotice(null)
    try {
      await documentsApi.deleteImage(id, image.id)
      const remaining = orderedPages.filter(page => page.id !== image.id)
      const next = remaining[Math.min(orderedPages.indexOf(image), remaining.length - 1)]
      if (selectedPage?.id === image.id) setSelectedId(next?.id ?? null)
      setPageOverrides(current => ({ ...current, [image.id]: null }))
      setPageLabels(current => { const next = { ...current }; delete next[image.id]; return next })
      setLabelStatuses(current => { const next = { ...current }; delete next[image.id]; return next })
      savedPageLabels.current.delete(image.id)
      setPageOrder(null)
      setPageNotice({ kind: 'success', text: 'Image deleted.' }); setRefresh(value => value + 1)
    } catch (error) { setPageNotice({ kind: 'error', text: `Image was not deleted. ${error.message} Retry Delete image.` }) }
    finally { mutationPending.current = false; setDeletingId(null); setBusy(false) }
  }
  // Saves the crop, then the split, as new images; or turns the page. The upload is kept for Undo.
  async function applyImageEdit(image, change) {
    if (busy || pageUpload.busy || transcriptDirty || labelSavePending || ocrProcessing) return false
    const kind = change.rotate != null ? 'rotate' : change.split != null ? 'split' : 'crop'
    setBusy(true); setPageNotice(null)
    try {
      const result = kind === 'rotate' ? await documentsApi.rotateImage(id, image.id, change.rotate)
        : await applyPagePreparation(id, image.id, change)
      const nextId = Array.isArray(result) ? result[0].id : image.id
      setSelectedId(nextId)
      // The old transcript belongs to the previous pixels, not the edited page.
      setPageOverrides(current => { const next = { ...current }; delete next[image.id]; return next })
      setSavedImageEdit({ id: nextId, message: kind === 'split' ? 'Split saved. Review the two new images, then continue.'
        : kind === 'rotate' ? 'Rotation saved. Continue here or switch to another image.' : 'Crop saved. Continue here or switch to another image.' })
      setPageOrder(null)
      setPageNotice({ kind: 'success', text: kind === 'split' ? 'Image split into two images, one per page. Start OCR when the images are ready.'
        : kind === 'rotate' ? 'Rotation saved. Start OCR when the image is ready.' : 'Crop saved. Start OCR when the images are ready.' })
      setRefresh(current => current + 1)
      return true
    } catch (error) { setPageNotice({ kind: 'error', text: error.message }); return false } finally { setBusy(false) }
  }
  async function undoImageEdit(kind, image) {
    if (busy || pageUpload.busy || transcriptDirty || labelSavePending || ocrProcessing) return
    const warning = kind === 'split'
      ? 'Restore the original image? The two split images, their labels, order, and OCR will be replaced.'
      : 'Restore this image before its crop? Its current OCR will be replaced.'
    if (!window.confirm(warning)) return
    setBusy(true); setPageNotice(null)
    try {
      if (kind === 'split') await documentsApi.undoSplit(id, image.id)
      else await documentsApi.undoCrop(id, image.id)
      setPageOverrides(current => { const next = { ...current }; delete next[image.id]; return next })
      setPageOrder(null)
      setPageNotice({ kind: 'success', text: 'Image edit undone. Start OCR when the images are ready.' })
      setRefresh(current => current + 1)
    } catch (error) { setPageNotice({ kind: 'error', text: error.message }) } finally { setBusy(false) }
  }
  function savePageLabel(image, value) {
    const normalized = value.trim() || null
    if (normalized === savedLabelFor(image)) {
      setLabelStatuses(current => ({ ...current, [image.id]: 'Saved' }))
      return Promise.resolve(true)
    }
    const existing = labelSavePromises.current.get(image.id)
    if (existing?.value === normalized) return existing.promise
    setLabelStatuses(current => ({ ...current, [image.id]: 'Saving…' }))
    const promise = documentsApi.updateImage(id, image.id, { page_label: normalized })
      .then(() => {
        savedPageLabels.current.set(image.id, normalized)
        setLabelStatuses(current => ({ ...current, [image.id]: 'Saved' }))
        return true
      })
      .catch(error => {
        setLabelStatuses(current => ({ ...current, [image.id]: 'Save failed' }))
        setPageNotice({ kind: 'error', text: error.message })
        return false
      })
      .finally(() => {
        if (labelSavePromises.current.get(image.id)?.promise === promise) labelSavePromises.current.delete(image.id)
      })
    labelSavePromises.current.set(image.id, { value: normalized, promise })
    return promise
  }
  async function saveAllPageLabels() {
    const changed = pages.filter(image => {
      const value = pageLabels[image.id] ?? image.page_label ?? ''
      return (value.trim() || null) !== savedLabelFor(image)
    })
    if (!changed.length) return
    setPageNotice(null)
    const saved = await Promise.all(changed.map(image => savePageLabel(image, pageLabels[image.id] ?? image.page_label ?? '')))
    if (saved.every(Boolean)) {
      setPageNotice({ kind: 'success', text: 'All page labels saved.' })
    }
  }
  function movePage(imageId, offset) {
    if (ocrActive) return
    const current = orderedPages.map(image => image.id)
    const index = current.indexOf(imageId)
    const target = index + offset
    if (index < 0 || target < 0 || target >= current.length) return
    ;[current[index], current[target]] = [current[target], current[index]]
    setPageOrder({ key: orderKey, ids: current })
  }
  function movePageTo(imageId, targetId, after) {
    if (ocrActive || imageId === targetId) return
    const current = orderedPages.map(image => image.id)
    const from = current.indexOf(imageId)
    if (from < 0 || !current.includes(targetId)) return
    const [moving] = current.splice(from, 1)
    const targetIndex = current.indexOf(targetId)
    current.splice(targetIndex + (after ? 1 : 0), 0, moving)
    setPageOrder({ key: orderKey, ids: current })
  }
  async function savePageOrder() {
    if (!orderChanged || busy || pageUpload.busy || transcriptDirty || labelSavePending || ocrActive) return
    if (!window.confirm('Save this new image order? This can queue OCR/PDF processing, rebuild the searchable PDF, and rerun OCR if saved text cannot be reused.')) return
    setBusy(true); setPageNotice(null)
    try {
      await documentsApi.reorderImages(id, orderedPages.map(image => image.id))
      setPageNotice({ kind: 'success', text: 'Image order saved. OCR/PDF processing may be queued.' })
      setRefresh(value => value + 1)
    } catch (error) { setPageNotice({ kind: 'error', text: error.message }) } finally { setBusy(false) }
  }
  async function startOcr() {
    if (busy || pageUpload.busy || transcriptDirty) return
    setBusy(true); setPageNotice(null)
    try {
      await documentsApi.completeUpload(id)
      setPageNotice({ kind: 'success', text: 'Text recognition queued.' })
      setRefresh(value => value + 1)
    } catch (error) { setPageNotice({ kind: 'error', text: error.message }) } finally { setBusy(false) }
  }
  async function removeDocument() {
    if (!window.confirm(`Delete the entire archive “${record.reference}”? This cannot be undone.`)) return
    setBusy(true)
    try { await documentsApi.delete(id); navigateWithoutWarning('#view=edit') }
    catch (error) { setNotice({ kind: 'error', text: error.message }); setBusy(false) }
  }

  async function removeListedDocument(item) {
    if (listBusyId !== null) return
    if (!window.confirm(`Delete the entire archive “${item.reference}”? It will disappear from the site and cannot be restored in the editor.`)) return
    setListBusyId(item.id); setListNotice(null)
    try {
      await documentsApi.delete(item.id)
      setListNotice({ kind: 'success', text: `Archive “${item.reference}” deleted.` })
      // Move back when the final item on a later page is removed.
      if (listing.data?.items.length === 1 && pageNumber > 1) setPageNumber(pageNumber - 1)
      else setRefresh(value => value + 1)
    } catch (error) { setListNotice({ kind: 'error', text: error.message }) }
    finally { setListBusyId(null) }
  }

  return <div className={styles.page}>
    <EditorPageHeading eyebrow="ARCHIVE MANAGEMENT" title="Edit archives"
      description="Choose an archive to update its details, rotate, crop or split its images, and correct transcripts." />
    {!id ? <section className={styles.catalog} aria-label="Choose an archive">
      <div className={styles.sectionHeading}><div><p className={styles.sectionKicker}>COLLECTION</p><h2>Choose an archive</h2></div><span className={styles.count}>{listing.data?.total ?? '—'} archives</span></div>
      <form className={styles.search} onSubmit={event => { event.preventDefault(); setSearch(query.trim()); setPageNumber(1) }}>
        <label className={styles.srOnly} htmlFor="edit-search">Find an archive</label><div><span className={styles.searchIcon} aria-hidden="true">⌕</span><input id="edit-search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search references and metadata" /><button type="submit">Search archive <span aria-hidden="true">→</span></button></div>
      </form>
      {listNotice && <p className={listNotice.kind === 'error' ? styles.error : styles.success} role={listNotice.kind === 'error' ? 'alert' : 'status'}>{listNotice.text}</p>}
      {!listing.data ? <p role={listing.error ? 'alert' : 'status'}>{listing.error?.message || 'Loading archives…'} {listing.error && <button onClick={listing.retry}>Try again</button>}</p> : listing.data.items.length === 0 ? <p>No archives found.</p> : <>
        <ul className={styles.list}>{listing.data.items.map(item => {
          const editHref = `#view=edit&id=${item.id}`
          return <li key={item.id}>
            <span className={styles.fileMark} aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path className={styles.filePaper} d="M6 3.75h8l4 4v12.5H6z" />
                <path className={styles.fileLines} d="M14 3.75v4h4M9 12h6M9 15.5h6" />
              </svg>
            </span>
            <a className={styles.fileSummary} href={editHref} aria-label={`Edit archive ${item.reference}`}>
              <strong>{item.reference}</strong>
              <span>{item.authors.join(', ') || 'No author recorded'} <i aria-hidden="true">·</i> {item.subjects.length ? item.subjects.join(', ') : 'No subjects recorded'}</span>
            </a>
            <button type="button" className={styles.danger} aria-label={`Delete archive ${item.reference}`} disabled={listBusyId !== null} onClick={() => removeListedDocument(item)}>{listBusyId === item.id ? 'Deleting…' : 'Delete'}</button>
          </li>
        })}</ul>
        <nav className={styles.pagination}><button disabled={pageNumber <= 1} onClick={() => setPageNumber(pageNumber - 1)}>← Previous</button><span>Page {listing.data.page} of {Math.max(1, Math.ceil(listing.data.total / listing.data.page_size))}</span><button disabled={pageNumber * listing.data.page_size >= listing.data.total} onClick={() => setPageNumber(pageNumber + 1)}>Next →</button></nav>
      </>}
    </section> : <>
      <a href="#view=edit" className={styles.back}>← All archives</a>
      {!record ? <p role={recordRequest.error ? 'alert' : 'status'}>{recordRequest.error?.message || 'Loading archive…'}</p> : <>
        <div className={styles.editorHeading}><div><p className={styles.sectionKicker}>ARCHIVE RECORD</p><h2>{record.reference}</h2></div><button className={styles.danger} disabled={busy || transcriptDirty} onClick={removeDocument}><span aria-hidden="true">×</span> Delete archive</button></div>
        <form className={styles.form} onSubmit={save}>
          <div className={styles.formIntro}><h3>Metadata</h3><p>Describe this archive. Put each author and subject on its own line.</p></div>
          <label>Archive reference<input required value={form.reference} onChange={event => updateForm({ reference: event.target.value })} /></label>
          <label>Authors <small>One per line, as written in the record (for example “Hutchinson, Thomas”).</small><textarea rows="3" value={form.authors} onChange={event => updateForm({ authors: event.target.value })} /></label>
          <label>Subjects <small>One per line.</small><textarea rows="3" value={form.subjects} onChange={event => updateForm({ subjects: event.target.value })} /></label>
          <fieldset><legend>Year range</legend><label>From<input type="number" min="1" max="9999" value={form.year_from} onChange={event => updateForm({ year_from: event.target.value })} /></label><label>To<input type="number" min="1" max="9999" value={form.year_to} onChange={event => updateForm({ year_to: event.target.value })} /></label></fieldset>
          <section className={styles.formPlaces} aria-labelledby="document-places-heading">
            <div className={styles.formPlacesHeading}><div><p className={styles.sectionKicker}>ARCHIVE PLACES</p><h3 id="document-places-heading">Places</h3></div><p>Add a place to this archive or remove an existing link. Changes save immediately.</p></div>
            <DocumentPlaces documentId={id} initial={record.locations ?? []} key={id} hideLabel editorMode />
          </section>
          {notice && <p className={notice.kind === 'error' ? styles.error : styles.success} role={notice.kind === 'error' ? 'alert' : 'status'}>{notice.text}</p>}
          <button className={styles.save} disabled={busy || transcriptDirty}>Save metadata</button>
        </form>
        <section className={styles.pages}>
          <div className={styles.sectionHeading}><div><p className={styles.sectionKicker}>IMAGE MANAGEMENT</p><h2>Images</h2></div><div className={styles.pageHeadingActions}><span className={styles.count}>{pagesRequest.data?.length ?? '—'} images</span><button type="button" disabled={busy || transcriptDirty || transcriptSaving || labelSavePending || ocrActive} onClick={() => setAddingPages(value => !value)}>{addingPages ? 'Close uploader' : 'Add images'}</button></div></div>
          <p className={styles.ocrImpact}>Prepare crops, splits, and image order first. When the images are ready, start text recognition below. Image changes remove an outdated searchable PDF until recognition runs again.</p>
          {addingPages && <div className={styles.addPagesPanel}>
            <p>Choose one or more images. They will be added after the existing images in the order shown.</p>
            <PageTray queue={pageUpload} heading="Images to add" />
            {pageUpload.error && <p className={styles.error} role="alert">{pageUpload.error.message}</p>}
            {pageUpload.counts.failed > 0 && !pageUpload.busy && <button type="button" onClick={() => pageUpload.retryFailed(id)}>Retry {pageUpload.counts.failed} failed</button>}
            {pageUpload.counts.ready > 0 && <button type="button" className={styles.saveOrder} disabled={busy || transcriptDirty || transcriptSaving || labelSavePending || ocrActive || pageUpload.busy} onClick={() => pageUpload.upload(id)}>{pageUpload.busy ? 'Uploading images…' : `Upload ${pageUpload.counts.ready} ${pageUpload.counts.ready === 1 ? 'image' : 'images'}`}</button>}
            {pageUpload.completion.state === 'saved' && <p className={styles.success} role="status">Images uploaded. Review the updated list, then run text recognition if the OCR status says it is needed.</p>}
          </div>}
          <div className={styles.ocrStatus} role={jobRequest.data?.status === 'failed' ? 'alert' : 'status'}>
            <span>OCR status: {needsRecognition && !ocrActive && pages.length ? 'Images need text recognition' : ocrStatusLabel(jobRequest.data, !jobRequest.loading, jobRequest.error)}</span>
            {ocrActive && <span>Image order and deletion wait for OCR to finish. Crop and split can cancel a queued job.</span>}
            {jobRequest.data?.status === 'failed' && <span>{jobRequest.data.error || 'The OCR job failed.'}</span>}
            {pages.length > 0 && needsRecognition && !ocrActive && <button type="button" disabled={busy || pageUpload.busy || transcriptDirty || labelSavePending} onClick={startOcr}>{jobRequest.data?.status === 'failed' ? 'Retry OCR' : 'Start text recognition'}</button>}
            {jobRequest.error && <button type="button" onClick={jobRequest.retry}>Check status again</button>}
          </div>
          {!pagesRequest.data ? <p role={pagesRequest.error ? 'alert' : 'status'}>{pagesRequest.error?.message || 'Loading images…'} {pagesRequest.error && <button type="button" onClick={pagesRequest.retry}>Retry loading images</button>}</p> : pages.length === 0 ? <p>This archive has no images.</p> : <>
            <div className={styles.workspace}>
              {/* The pages stay in view at the side; the selected page opens in the work area. */}
              <div className={styles.stripColumn}>
                <p className={styles.dragHint}>Click an image to open it. Drag to reorder.</p>
                <ol className={styles.pageStrip} aria-label="Images">{orderedPages.map((image, index) => <li key={image.id}
                  draggable={!busy && !pageUpload.busy && !transcriptDirty && !labelSavePending && !ocrActive}
                  className={[styles.stripCard, selectedPage?.id === image.id ? styles.selectedCard : '', draggingPageId === image.id ? styles.draggingPage : '', dropTargetPageId === image.id && draggingPageId !== image.id ? styles.pageDropTarget : ''].join(' ')}
                  onDragStart={event => {
                    if (event.target.closest('input,textarea,select,a,[contenteditable="true"]')) { event.preventDefault(); return }
                    draggingPageRef.current = image.id
                    event.dataTransfer.effectAllowed = 'move'
                    event.dataTransfer.setData('text/plain', String(image.id))
                    event.dataTransfer.setData('text/x-archive-page', String(image.id))
                    setDraggingPageId(image.id)
                  }}
                  onDragEnd={() => { draggingPageRef.current = null; setDraggingPageId(null); setDropTargetPageId(null) }}
                  onDragOver={event => {
                    const sourceId = draggingPageRef.current
                    if (sourceId === null || sourceId === image.id) return
                    event.preventDefault()
                    event.dataTransfer.dropEffect = 'move'
                    setDropTargetPageId(image.id)
                  }}
                  onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDropTargetPageId(null) }}
                  onDrop={event => {
                    event.preventDefault()
                    const source = Number(event.dataTransfer.getData('text/x-archive-page') || event.dataTransfer.getData('text/plain') || draggingPageRef.current)
                    const bounds = event.currentTarget.getBoundingClientRect()
                    const after = event.clientY > bounds.top + bounds.height / 2
                    if (Number.isFinite(source)) movePageTo(source, image.id, after)
                    draggingPageRef.current = null
                    setDraggingPageId(null)
                    setDropTargetPageId(null)
                  }}>
                  <button type="button" className={styles.thumbSlot} aria-label={`Preview Image ${displayPageLabel(image)}`} aria-pressed={selectedPage?.id === image.id} disabled={busy || transcriptSaving} onClick={() => selectPage(image.id)} title="Open this image; drag to reorder">
                    <ProtectedImage draggable="false" className={styles.pageThumbnail} src={image.thumbnail_url} alt={`Thumbnail of ${displayPageLabel(image)}`} loading="lazy" />
                  </button>
                  <div className={styles.stripMeta}>
                    <span className={styles.stripLabel}>{displayPageLabel(image)}</span>
                    <span className={styles.stripState}>{image.ocr_corrected ? 'Checked' : image.ocr_text == null ? 'No text' : ''}</span>
                    <div className={styles.orderControls} aria-label={`Reorder ${displayPageLabel(image)}`}>
                      <button type="button" aria-label={`Move ${displayPageLabel(image)} earlier`} disabled={busy || pageUpload.busy || transcriptDirty || labelSavePending || ocrActive || index === 0} onClick={() => movePage(image.id, -1)}>↑</button>
                      <button type="button" aria-label={`Move ${displayPageLabel(image)} later`} disabled={busy || pageUpload.busy || transcriptDirty || labelSavePending || ocrActive || index === orderedPages.length - 1} onClick={() => movePage(image.id, 1)}>↓</button>
                    </div>
                  </div>
                </li>)}</ol>
                {hasUnsavedLabels && <button type="button" className={styles.saveLabels} disabled={busy || transcriptDirty} onClick={saveAllPageLabels}>Save all labels</button>}
                {orderChanged && <button type="button" className={styles.saveOrder} disabled={busy || transcriptDirty || labelSavePending || ocrActive} onClick={savePageOrder}>Save image order</button>}
              </div>

              {selectedPage && (() => {
                const image = selectedPage
                const index = orderedPages.indexOf(image)
                const step = offset => { const next = orderedPages[index + offset]; if (next) selectPage(next.id) }
                const locked = busy || pageUpload.busy || transcriptDirty || labelSavePending
                return <section className={styles.workArea} ref={panel} aria-label={`Image ${displayPageLabel(image)}`}>
                  <div className={styles.workHead}>
                    <div><p className={styles.sectionKicker}>IMAGE {index + 1} OF {orderedPages.length}</p><h3>Image {displayPageLabel(image)}</h3></div>
                    <label className={styles.workLabel}><span>Page label</span>
                      <input placeholder="Page label, e.g. 6–7" disabled={labelStatuses[image.id] === 'Saving…'} value={pageLabels[image.id] ?? image.page_label ?? ''}
                        onChange={event => { setPageLabels(current => ({ ...current, [image.id]: event.target.value })); setLabelStatuses(current => ({ ...current, [image.id]: 'Unsaved · saves when you leave this field' })) }}
                        onBlur={event => savePageLabel(image, event.currentTarget.value)} />
                      <small className={styles.labelStatus} aria-live="polite">{labelStatuses[image.id] || 'Auto-saves when you leave this field'}</small>
                    </label>
                    <div className={styles.workNav}>
                      <button type="button" disabled={index === 0 || busy || transcriptSaving} onClick={() => step(-1)}>← Previous image</button>
                      <button type="button" disabled={index === orderedPages.length - 1 || busy || transcriptSaving} onClick={() => step(1)}>Next image →</button>
                    </div>
                  </div>
                  <div className={styles.toolBar}>
                    <div className={styles.tools} role="group" aria-label="Work on this image">
                      <button type="button" aria-pressed={tool === 'text'} onClick={() => setTool('text')}>Transcript</button>
                      <button type="button" aria-pressed={tool === 'image'} disabled={locked || ocrProcessing} onClick={() => setTool('image')}>Crop / split / rotate</button>
                    </div>
                    <div className={styles.pageActions}>
                      {image.crop_box && JSON.stringify(image.crop_box) !== JSON.stringify(image.crop_base_box) && <button type="button" disabled={locked || ocrProcessing} onClick={() => undoImageEdit('crop', image)}>Undo crop</button>}
                      {image.split_id && pages.filter(page => page.split_id === image.split_id).length === 2 && <button type="button" disabled={locked || ocrProcessing} onClick={() => undoImageEdit('split', image)}>Undo split</button>}
                      <button type="button" disabled={locked || ocrActive} className={styles.danger} onClick={() => removePage(image)}>{deletingId === image.id ? 'Deleting…' : 'Delete image'}</button>
                    </div>
                  </div>
                  {tool === 'image'
                    ? <PageImageEditor key={`${image.id}:${image.image_version}`} documentId={id} image={image} busy={busy || transcriptDirty} onApply={change => applyImageEdit(image, change)} onRotate={degrees => applyImageEdit(image, { rotate: degrees })} onClose={() => setTool('text')}
                      savedMessage={savedImageEdit?.id === image.id ? savedImageEdit.message : null}
                      onPrevious={index > 0 ? () => step(-1) : null}
                      onNext={index < orderedPages.length - 1 ? () => step(1) : null} />
                    : <TranscriptEditor key={`${image.id}:${image.image_version}`} documentId={id} page={image}
                      imageUrl={pageImageUrl(id, image.id, 'full', image.image_version)}
                      pager={{ index, total: orderedPages.length, onPrevious: () => step(-1), onNext: () => step(1) }}
                      disabled={busy || pageUpload.busy || ocrActive || jobRequest.loading || Boolean(jobRequest.error)}
                      onDirty={setTranscriptDirty}
                      onBusy={setTranscriptSaving}
                      onSaved={saved => {
                        setPageOverrides(current => ({ ...current, [saved.id]: { ocr_text: saved.ocr_text, ocr_corrected: saved.ocr_corrected, text_lines: saved.text_lines } }))
                        jobRequest.retry()
                      }} />}
                </section>
              })()}
            </div>
          </>}
          {pageNotice && <p className={pageNotice.kind === 'error' ? styles.error : styles.success} role={pageNotice.kind === 'error' ? 'alert' : 'status'}>{pageNotice.text}</p>}
        </section>
      </>}
    </>}
  </div>
}
