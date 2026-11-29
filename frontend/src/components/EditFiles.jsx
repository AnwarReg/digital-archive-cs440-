import { useEffect, useRef, useState } from 'react'
import { useArchive } from '../hooks/useArchive'
import { navigateWithoutWarning, useLeaveWarning } from '../hooks/useLeaveWarning'
import { documentsApi } from '../services/documentsApi'
import { parseLines } from '../services/documentForm'
import { orderPages, pageImageUrl } from '../services/documentPages'
import { ocrStatusLabel } from '../services/ocrStatus'
import ProtectedImage from './ProtectedImage'
import PageImageEditor from './PageImageEditor'
import EditorGallery from './EditorGallery'
import ViewportItem from './ViewportItem'
import TranscriptEditor from './TranscriptEditor'
import DocumentPlaces from './DocumentPlaces'
import styles from './EditFiles.module.css'

const emptyForm = { reference: '', authors: '', subjects: '', year_from: '', year_to: '' }

export default function EditFiles({ route }) {
  const [query, setQuery] = useState(route.q || '')
  const [search, setSearch] = useState(route.q || '')
  const [pageNumber, setPageNumber] = useState(1)
  const [refresh, setRefresh] = useState(0)
  const listing = useArchive('list', { q: search, page: pageNumber, page_size: 20 }, refresh)
  const id = /^[1-9]\d*$/.test(route.id ?? '') ? route.id : null
  const recordRequest = useArchive('get', id, refresh)
  const pagesRequest = useArchive('images', id, refresh)
  const jobRequest = useArchive('ocrJob', id, refresh)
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
  const [editingImageId, setEditingImageId] = useState(null)
  const [savedImageEdit, setSavedImageEdit] = useState(null)
  const [busy, setBusy] = useState(false)
  const ocrJobWasActive = useRef(false)
  const [pageLabels, setPageLabels] = useState({})
  const [labelStatuses, setLabelStatuses] = useState({})
  const labelSavePromises = useRef(new Map())
  const savedPageLabels = useRef(new Map())
  const [pageOrder, setPageOrder] = useState(null)
  const [selectedId, setSelectedId] = useState(null)
  const [transcriptDirty, setTranscriptDirty] = useState(false)
  const [transcriptSaving, setTranscriptSaving] = useState(false)
  const [pageOverrides, setPageOverrides] = useState({})
  const [deletingId, setDeletingId] = useState(null)
  const mutationPending = useRef(false)
  useLeaveWarning(transcriptDirty || busy)
  const pages = pagesRequest.data ? orderPages(pagesRequest.data.filter(image => pageOverrides[image.id] !== null).map(image => ({ ...image, ...pageOverrides[image.id] }))) : []
  const orderKey = pages.map(image => `${image.id}:${image.position}`).join('|')
  const orderedPages = pageOrder?.key === orderKey
    ? pageOrder.ids.map(imageId => pages.find(image => image.id === imageId)).filter(Boolean)
    : pages
  const selectedPage = orderedPages.find(image => image.id === selectedId) || orderedPages[0]
  function selectPage(imageId) {
    if (transcriptSaving || busy) return false
    if (imageId === selectedPage?.id) return true
    if (transcriptDirty && !window.confirm('Discard unsaved transcript changes and open another page?')) return false
    setTranscriptDirty(false); setSelectedId(imageId)
    return true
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
    if (busy || mutationPending.current || transcriptDirty || labelSavePending || ocrActive) return
    if (!window.confirm(`Delete page ${displayPageLabel(image)} from “${record.reference}”? This cannot be undone. This can queue OCR/PDF processing, rebuild the searchable PDF, and rerun OCR if saved text cannot be reused.`)) return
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
      setPageNotice({ kind: 'success', text: 'Page deleted.' }); setRefresh(value => value + 1)
    } catch (error) { setPageNotice({ kind: 'error', text: `Page was not deleted. ${error.message} Retry Delete page.` }) }
    finally { mutationPending.current = false; setDeletingId(null); setBusy(false) }
  }
  async function applyImageEdit(kind, image, value) {
    if (busy || transcriptDirty || labelSavePending || ocrProcessing) return
    setBusy(true); setPageNotice(null)
    try {
      const result = kind === 'split' ? await documentsApi.splitImage(id, image.id, value)
        : kind === 'rotate' ? await documentsApi.rotateImage(id, image.id, value)
          : await documentsApi.cropImage(id, image.id, value)
      const nextId = kind === 'split' ? result[0].id : image.id
      setEditingImageId(nextId)
      // The old transcript belongs to the previous pixels, not the edited page.
      setPageOverrides(current => { const next = { ...current }; delete next[image.id]; return next })
      setSavedImageEdit({ id: nextId, message: kind === 'split' ? 'Split saved. Review the two pages, then continue.'
        : kind === 'rotate' ? 'Rotation saved. Continue here or switch to another page.' : 'Crop saved. Continue here or switch to another page.' })
      setPageOrder(null)
      setPageNotice({ kind: 'success', text: kind === 'split' ? 'Image split into two pages. Start OCR when the pages are ready.'
        : kind === 'rotate' ? 'Page rotated. Start OCR when the pages are ready.' : 'Crop saved. Start OCR when the pages are ready.' })
      setRefresh(current => current + 1)
      return true
    } catch (error) { setPageNotice({ kind: 'error', text: error.message }); return false } finally { setBusy(false) }
  }
  async function undoImageEdit(kind, image) {
    if (busy || transcriptDirty || labelSavePending || ocrProcessing) return
    const warning = kind === 'split'
      ? 'Restore the original page? The two split pages, their labels, order, and OCR will be replaced.'
      : 'Restore this page before its crop? Its current OCR will be replaced.'
    if (!window.confirm(warning)) return
    setBusy(true); setPageNotice(null)
    try {
      if (kind === 'split') await documentsApi.undoSplit(id, image.id)
      else await documentsApi.undoCrop(id, image.id)
      setEditingImageId(null)
      setPageOverrides(current => { const next = { ...current }; delete next[image.id]; return next })
      setPageOrder(null)
      setPageNotice({ kind: 'success', text: 'Image edit undone. Start OCR when the pages are ready.' })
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
  async function savePageOrder() {
    if (!orderChanged || busy || transcriptDirty || labelSavePending || ocrActive) return
    if (!window.confirm('Save this new page order? This can queue OCR/PDF processing, rebuild the searchable PDF, and rerun OCR if saved text cannot be reused.')) return
    setBusy(true); setPageNotice(null)
    try {
      await documentsApi.reorderImages(id, orderedPages.map(image => image.id))
      setPageNotice({ kind: 'success', text: 'Page order saved. OCR/PDF processing may be queued.' })
      setRefresh(value => value + 1)
    } catch (error) { setPageNotice({ kind: 'error', text: error.message }) } finally { setBusy(false) }
  }
  async function startOcr() {
    if (busy || transcriptDirty) return
    setBusy(true); setPageNotice(null)
    try {
      await documentsApi.completeUpload(id)
      setPageNotice({ kind: 'success', text: 'Text recognition queued.' })
      setRefresh(value => value + 1)
    } catch (error) { setPageNotice({ kind: 'error', text: error.message }) } finally { setBusy(false) }
  }
  async function removeDocument() {
    if (!window.confirm(`Delete the entire document “${record.reference}”? This cannot be undone.`)) return
    setBusy(true)
    try { await documentsApi.delete(id); navigateWithoutWarning('#view=edit') }
    catch (error) { setNotice({ kind: 'error', text: error.message }); setBusy(false) }
  }

  async function removeListedDocument(item) {
    if (listBusyId !== null) return
    if (!window.confirm(`Delete the entire document “${item.reference}”? It will disappear from the archive and cannot be restored in the editor.`)) return
    setListBusyId(item.id); setListNotice(null)
    try {
      await documentsApi.delete(item.id)
      setListNotice({ kind: 'success', text: `Document “${item.reference}” deleted.` })
      // Move back when the final item on a later page is removed.
      if (listing.data?.items.length === 1 && pageNumber > 1) setPageNumber(pageNumber - 1)
      else setRefresh(value => value + 1)
    } catch (error) { setListNotice({ kind: 'error', text: error.message }) }
    finally { setListBusyId(null) }
  }

  return <div className={styles.page}>
    <p className={styles.eyebrow}>ARCHIVE MANAGEMENT</p><h1>Edit files</h1>
    <p className={styles.lead}>Choose a document to update metadata, crop or split scanned pages, and correct transcripts.</p>
    {!id ? <section className={styles.catalog} aria-label="Choose a document">
      <div className={styles.sectionHeading}><div><p className={styles.sectionKicker}>COLLECTION</p><h2>Choose a document</h2></div><span className={styles.count}>{listing.data?.total ?? '—'} files</span></div>
      <form className={styles.search} onSubmit={event => { event.preventDefault(); setSearch(query.trim()); setPageNumber(1) }}>
        <label className={styles.srOnly} htmlFor="edit-search">Find a document</label><div><span className={styles.searchIcon} aria-hidden="true">⌕</span><input id="edit-search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search references and metadata" /><button type="submit">Search archive <span aria-hidden="true">→</span></button></div>
      </form>
      {listNotice && <p className={listNotice.kind === 'error' ? styles.error : styles.success} role={listNotice.kind === 'error' ? 'alert' : 'status'}>{listNotice.text}</p>}
      {!listing.data ? <p role={listing.error ? 'alert' : 'status'}>{listing.error?.message || 'Loading documents…'} {listing.error && <button onClick={listing.retry}>Try again</button>}</p> : listing.data.items.length === 0 ? <p>No documents found.</p> : <>
        <ul className={styles.list}>{listing.data.items.map(item => <li key={item.id}><span className={styles.fileMark} aria-hidden="true">D</span><div className={styles.fileSummary}><strong>{item.reference}</strong><span>{item.authors.join(', ') || 'No author recorded'} <i aria-hidden="true">·</i> {item.subjects.length ? item.subjects.join(', ') : 'No subjects recorded'}</span></div><a href={`#view=edit&id=${item.id}`}>Edit file <span aria-hidden="true">→</span></a><button type="button" className={styles.danger} aria-label={`Delete document ${item.reference}`} disabled={listBusyId !== null} onClick={() => removeListedDocument(item)}>{listBusyId === item.id ? 'Deleting…' : 'Delete'}</button></li>)}</ul>
        <nav className={styles.pagination}><button disabled={pageNumber <= 1} onClick={() => setPageNumber(pageNumber - 1)}>← Previous</button><span>Page {listing.data.page} of {Math.max(1, Math.ceil(listing.data.total / listing.data.page_size))}</span><button disabled={pageNumber * listing.data.page_size >= listing.data.total} onClick={() => setPageNumber(pageNumber + 1)}>Next →</button></nav>
      </>}
    </section> : <>
      <a href="#view=edit" className={styles.back}>← All files</a>
      {!record ? <p role={recordRequest.error ? 'alert' : 'status'}>{recordRequest.error?.message || 'Loading document…'}</p> : <>
        <div className={styles.editorHeading}><div><p className={styles.sectionKicker}>DOCUMENT RECORD</p><h2>{record.reference}</h2></div><button className={styles.danger} disabled={busy || transcriptDirty} onClick={removeDocument}><span aria-hidden="true">×</span> Delete document</button></div>
        <form className={styles.form} onSubmit={save}>
          <div className={styles.formIntro}><h3>Metadata</h3><p>Describe this archival file. Put each author and subject on its own line.</p></div>
          <label>Archive reference<input required value={form.reference} onChange={event => updateForm({ reference: event.target.value })} /></label>
          <label>Authors <small>One per line, as written in the record (for example “Hutchinson, Thomas”).</small><textarea rows="3" value={form.authors} onChange={event => updateForm({ authors: event.target.value })} /></label>
          <label>Subjects <small>One per line.</small><textarea rows="3" value={form.subjects} onChange={event => updateForm({ subjects: event.target.value })} /></label>
          <fieldset><legend>Year range</legend><label>From<input type="number" min="1" max="9999" value={form.year_from} onChange={event => updateForm({ year_from: event.target.value })} /></label><label>To<input type="number" min="1" max="9999" value={form.year_to} onChange={event => updateForm({ year_to: event.target.value })} /></label></fieldset>
          {notice && <p className={notice.kind === 'error' ? styles.error : styles.success} role={notice.kind === 'error' ? 'alert' : 'status'}>{notice.text}</p>}
          <button className={styles.save} disabled={busy || transcriptDirty}>Save metadata</button>
        </form>
        <section className={styles.pages} aria-label="Document locations"><div className={styles.sectionHeading}><div><p className={styles.sectionKicker}>DOCUMENT LOCATIONS</p><h2>Places</h2></div></div><DocumentPlaces documentId={id} initial={record.locations ?? []} key={id} hideLabel /></section>
        <section className={styles.pages}>
          <div className={styles.sectionHeading}><div><p className={styles.sectionKicker}>IMAGE MANAGEMENT</p><h2>Scanned pages</h2></div><span className={styles.count}>{pagesRequest.data?.length ?? '—'} pages</span></div>
          <p className={styles.ocrImpact}>Prepare crops, splits, and page order first. When the pages are ready, start text recognition below. Image changes remove an outdated searchable PDF until recognition runs again.</p>
          <div className={styles.ocrStatus} role={jobRequest.data?.status === 'failed' ? 'alert' : 'status'}>
            <span>OCR status: {needsRecognition && !ocrActive && pages.length ? 'Pages need text recognition' : ocrStatusLabel(jobRequest.data, !jobRequest.loading, jobRequest.error)}</span>
            {ocrActive && <span>Page order and deletion wait for OCR to finish. Crop and split can cancel a queued job.</span>}
            {jobRequest.data?.status === 'failed' && <span>{jobRequest.data.error || 'The OCR job failed.'}</span>}
            {pages.length > 0 && needsRecognition && !ocrActive && <button type="button" disabled={busy || transcriptDirty || labelSavePending} onClick={startOcr}>{jobRequest.data?.status === 'failed' ? 'Retry OCR' : 'Start text recognition'}</button>}
            {jobRequest.error && <button type="button" onClick={jobRequest.retry}>Check status again</button>}
          </div>
          {!pagesRequest.data ? <p role={pagesRequest.error ? 'alert' : 'status'}>{pagesRequest.error?.message || 'Loading pages…'} {pagesRequest.error && <button type="button" onClick={pagesRequest.retry}>Retry loading pages</button>}</p> : pages.length === 0 ? <p>This document has no scanned pages.</p> : <>
            <EditorGallery photos={orderedPages.map(image => ({ ...image, caption: `Page ${displayPageLabel(image)}`, image_url: pageImageUrl(id, image.id, 'full', image.image_version) }))}
              name={record.reference} selectedId={selectedPage?.id} onSelect={selectPage} selectionDisabled={busy || transcriptSaving}
              onDelete={photo => removePage(orderedPages.find(image => image.id === photo.id))}
              disabled={busy || transcriptDirty || labelSavePending || ocrActive} deleting={deletingId !== null} />
            {selectedPage && <TranscriptEditor key={`${selectedPage.id}:${selectedPage.image_version}`} documentId={id} page={selectedPage}
              disabled={busy || ocrActive || jobRequest.loading || Boolean(jobRequest.error)} onDirty={setTranscriptDirty}
              onBusy={setTranscriptSaving}
              onSaved={image => setPageOverrides(current => ({ ...current, [image.id]: { ocr_text: image.ocr_text, ocr_corrected: image.ocr_corrected } }))} />}
            {orderedPages.length > 30 && <label className={styles.pageJump}>Jump to page
              <select value={selectedPage?.id ?? ''} onChange={event => {
                const imageId = Number(event.target.value)
                if (selectPage(imageId)) document.getElementById(`edit-page-${id}-${imageId}`)?.scrollIntoView?.({ block: 'nearest' })
              }}>{orderedPages.map((image, index) => <option key={image.id} value={image.id}>{image.page_label || `Page ${index + 1}`}</option>)}</select>
            </label>}
            <ol className={styles.pageList}>{orderedPages.map((image, index) => <ViewportItem key={image.id} id={`edit-page-${id}-${image.id}`}
              enabled={orderedPages.length > 30} estimateHeight={160} pinned={selectedPage?.id === image.id || editingImageId === image.id}>
              {() => <>
              <div className={styles.pageInfo}><span className={styles.thumbSlot}><ProtectedImage className={styles.pageThumbnail} src={image.thumbnail_url} alt={`Thumbnail of ${displayPageLabel(image)}`} loading="lazy" /></span><span className={styles.pageNumber}>{displayPageLabel(image)}</span><label><span className={styles.srOnly}>Page label</span><input placeholder="Page label, e.g. 6–7" disabled={labelStatuses[image.id] === 'Saving…'} value={pageLabels[image.id] ?? image.page_label ?? ''} onChange={event => { setPageLabels(current => ({ ...current, [image.id]: event.target.value })); setLabelStatuses(current => ({ ...current, [image.id]: 'Unsaved · saves when you leave this field' })) }} onBlur={event => savePageLabel(image, event.currentTarget.value)} /><span className={styles.labelStatus} aria-live="polite">{labelStatuses[image.id] || 'Auto-saves when you leave this field'}</span></label>
                <div className={styles.orderControls} aria-label={`Reorder ${displayPageLabel(image)}`}><button type="button" aria-label={`Move ${displayPageLabel(image)} earlier`} disabled={busy || transcriptDirty || labelSavePending || ocrActive || index === 0} onClick={() => movePage(image.id, -1)}>↑</button><button type="button" aria-label={`Move ${displayPageLabel(image)} later`} disabled={busy || transcriptDirty || labelSavePending || ocrActive || index === orderedPages.length - 1} onClick={() => movePage(image.id, 1)}>↓</button></div>
              </div><div className={styles.imageActions}>
                <button type="button" disabled={busy || transcriptSaving} aria-pressed={selectedPage?.id === image.id} onClick={() => selectPage(image.id)}>Preview / edit transcript</button>
                <button type="button" disabled={busy || transcriptDirty || labelSavePending || ocrProcessing} onClick={() => setEditingImageId(current => current === image.id ? null : image.id)}>Crop / split / rotate</button>
                {image.crop_box && JSON.stringify(image.crop_box) !== JSON.stringify(image.crop_base_box) && <button type="button" disabled={busy || transcriptDirty || labelSavePending || ocrProcessing} onClick={() => undoImageEdit('crop', image)}>Undo crop</button>}
                {image.split_id && pages.filter(page => page.split_id === image.split_id).length === 2 && <button type="button" disabled={busy || transcriptDirty || labelSavePending || ocrProcessing} onClick={() => undoImageEdit('split', image)}>Undo split</button>}
                <button type="button" disabled={busy || transcriptDirty || labelSavePending || ocrActive} className={styles.danger} onClick={() => removePage(image)}>{deletingId === image.id ? 'Deleting…' : 'Delete page'}</button>
              </div>
              {editingImageId === image.id && <PageImageEditor key={`${image.id}:${image.image_version}`} documentId={id} image={image} busy={busy || transcriptDirty} onApply={applyImageEdit} onClose={() => setEditingImageId(null)}
                savedMessage={savedImageEdit?.id === image.id ? savedImageEdit.message : null}
                onPrevious={index > 0 ? () => setEditingImageId(orderedPages[index - 1].id) : null}
                onNext={index < orderedPages.length - 1 ? () => setEditingImageId(orderedPages[index + 1].id) : null} />}
              </>}
            </ViewportItem>)}</ol>
            {hasUnsavedLabels && <button type="button" className={styles.saveLabels} disabled={busy || transcriptDirty} onClick={saveAllPageLabels}>Save all labels</button>}
            {orderChanged && <button type="button" className={styles.saveOrder} disabled={busy || transcriptDirty || labelSavePending || ocrActive} onClick={savePageOrder}>Save page order</button>}
          </>}
          {pageNotice && <p className={pageNotice.kind === 'error' ? styles.error : styles.success} role={pageNotice.kind === 'error' ? 'alert' : 'status'}>{pageNotice.text}</p>}
        </section>
      </>}
    </>}
  </div>
}
