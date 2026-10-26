import { useEffect, useState } from 'react'
import { useArchive } from '../hooks/useArchive'
import { documentsApi } from '../services/documentsApi'
import { orderPages, pageLabel } from '../services/documentPages'
import ProtectedImage from './ProtectedImage'
import DocumentLocations from './DocumentLocations'
import styles from './EditFiles.module.css'

const emptyForm = { reference: '', authors: '', subjects: '', year_from: '', year_to: '' }
const splitList = value => value.split(',').map(item => item.trim()).filter(Boolean)

export default function EditFiles({ route }) {
  const [query, setQuery] = useState(route.q || '')
  const [search, setSearch] = useState(route.q || '')
  const [pageNumber, setPageNumber] = useState(1)
  const [refresh, setRefresh] = useState(0)
  const listing = useArchive('list', { q: search, page: pageNumber, page_size: 20 })
  const id = /^[1-9]\d*$/.test(route.id ?? '') ? route.id : null
  const recordRequest = useArchive('get', id)
  const pagesRequest = useArchive('images', id)
  const record = recordRequest.data
  const [form, setForm] = useState(emptyForm)
  const [notice, setNotice] = useState(null)
  const [busy, setBusy] = useState(false)
  const [pageLabels, setPageLabels] = useState({})
  const [locationIds, setLocationIds] = useState([])

  useEffect(() => {
    if (!record) return
    setForm({ reference: record.reference, authors: record.authors.join(', '), subjects: record.subjects.join(', '), year_from: record.year_from ?? '', year_to: record.year_to ?? '' })
    setLocationIds((record.locations || []).map(location => location.id))
  }, [record])
  useEffect(() => { if (refresh) { recordRequest.retry(); pagesRequest.retry(); listing.retry() } }, [refresh])

  async function save(event) {
    event.preventDefault(); setBusy(true); setNotice(null)
    try {
      await documentsApi.update(id, { reference: form.reference, authors: splitList(form.authors), subjects: splitList(form.subjects), year_from: form.year_from === '' ? null : Number(form.year_from), year_to: form.year_to === '' ? null : Number(form.year_to) })
      setNotice({ kind: 'success', text: 'Metadata saved.' }); setRefresh(refresh + 1)
    } catch (error) { setNotice({ kind: 'error', text: error.message }) } finally { setBusy(false) }
  }
  async function removePage(image) {
    if (!window.confirm(`Delete page ${pageLabel(image)} from “${record.reference}”? This cannot be undone.`)) return
    setBusy(true); setNotice(null)
    try { await documentsApi.deleteImage(id, image.id); setNotice({ kind: 'success', text: 'Page deleted.' }); setRefresh(refresh + 1) }
    catch (error) { setNotice({ kind: 'error', text: error.message }) } finally { setBusy(false) }
  }
  async function savePageLabel(image) {
    setBusy(true); setNotice(null)
    try {
      const label = pageLabels[image.id] ?? image.page_label ?? ''
      await documentsApi.updateImage(id, image.id, { page_label: label.trim() || null })
      setNotice({ kind: 'success', text: `Label saved for ${pageLabel(image)}.` }); setRefresh(refresh + 1)
    } catch (error) { setNotice({ kind: 'error', text: error.message }) } finally { setBusy(false) }
  }
  async function saveLocations() {
    setBusy(true); setNotice(null)
    try {
      const current = new Set((record.locations || []).map(location => location.id))
      const selected = new Set(locationIds.map(Number))
      for (const locationId of current) if (!selected.has(locationId)) await documentsApi.unlinkLocation(id, locationId)
      for (const locationId of selected) if (!current.has(locationId)) await documentsApi.linkLocation(id, locationId)
      setNotice({ kind: 'success', text: 'Locations saved.' }); setRefresh(refresh + 1)
    } catch (error) { setNotice({ kind: 'error', text: error.message }) } finally { setBusy(false) }
  }
  async function removeDocument() {
    if (!window.confirm(`Delete the entire document “${record.reference}”? This cannot be undone.`)) return
    setBusy(true)
    try { await documentsApi.delete(id); window.location.hash = '#view=edit' }
    catch (error) { setNotice({ kind: 'error', text: error.message }); setBusy(false) }
  }

  return <div className={styles.page}>
    <p className={styles.eyebrow}>ARCHIVE MANAGEMENT</p><h1>Edit files</h1>
    <p className={styles.lead}>Choose a document to update its metadata or remove individual scanned pages.</p>
    {!id ? <section className={styles.catalog} aria-label="Choose a document">
      <div className={styles.sectionHeading}><div><p className={styles.sectionKicker}>COLLECTION</p><h2>Choose a document</h2></div><span className={styles.count}>{listing.data?.total ?? '—'} files</span></div>
      <form className={styles.search} onSubmit={event => { event.preventDefault(); setSearch(query.trim()); setPageNumber(1) }}>
        <label className={styles.srOnly} htmlFor="edit-search">Find a document</label><div><span className={styles.searchIcon} aria-hidden="true">⌕</span><input id="edit-search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search references and metadata" /><button type="submit">Search archive <span aria-hidden="true">→</span></button></div>
      </form>
      {!listing.data ? <p role={listing.error ? 'alert' : 'status'}>{listing.error?.message || 'Loading documents…'} {listing.error && <button onClick={listing.retry}>Try again</button>}</p> : listing.data.items.length === 0 ? <p>No documents found.</p> : <>
        <ul className={styles.list}>{listing.data.items.map(item => <li key={item.id}><span className={styles.fileMark} aria-hidden="true">D</span><div className={styles.fileSummary}><strong>{item.reference}</strong><span>{item.authors.join(', ') || 'No author recorded'} <i aria-hidden="true">·</i> {item.subjects.length ? item.subjects.join(', ') : 'No subjects recorded'}</span></div><a href={`#view=edit&id=${item.id}`}>Edit file <span aria-hidden="true">→</span></a></li>)}</ul>
        <nav className={styles.pagination}><button disabled={pageNumber <= 1} onClick={() => setPageNumber(pageNumber - 1)}>← Previous</button><span>Page {listing.data.page} of {Math.max(1, Math.ceil(listing.data.total / listing.data.page_size))}</span><button disabled={pageNumber * listing.data.page_size >= listing.data.total} onClick={() => setPageNumber(pageNumber + 1)}>Next →</button></nav>
      </>}
    </section> : <>
      <a href="#view=edit" className={styles.back}>← All files</a>
      {!record ? <p role={recordRequest.error ? 'alert' : 'status'}>{recordRequest.error?.message || 'Loading document…'}</p> : <>
        <div className={styles.editorHeading}><div><p className={styles.sectionKicker}>DOCUMENT RECORD</p><h2>{record.reference}</h2></div><button className={styles.danger} disabled={busy} onClick={removeDocument}><span aria-hidden="true">×</span> Delete document</button></div>
        <form className={styles.form} onSubmit={save}>
          <div className={styles.formIntro}><h3>Metadata</h3><p>Describe this archival file. Separate multiple authors and subjects with commas.</p></div>
          <label>Archive reference<input required value={form.reference} onChange={event => setForm({ ...form, reference: event.target.value })} /></label>
          <label>Authors <small>Separate multiple names with commas.</small><input value={form.authors} onChange={event => setForm({ ...form, authors: event.target.value })} /></label>
          <label>Subjects <small>Separate multiple subjects with commas.</small><input value={form.subjects} onChange={event => setForm({ ...form, subjects: event.target.value })} /></label>
          <fieldset><legend>Year range</legend><label>From<input type="number" min="1" max="9999" value={form.year_from} onChange={event => setForm({ ...form, year_from: event.target.value })} /></label><label>To<input type="number" min="1" max="9999" value={form.year_to} onChange={event => setForm({ ...form, year_to: event.target.value })} /></label></fieldset>
          {notice && <p className={notice.kind === 'error' ? styles.error : styles.success} role={notice.kind === 'error' ? 'alert' : 'status'}>{notice.text}</p>}
          <button className={styles.save} disabled={busy}>Save metadata</button>
        </form>
        <section className={styles.pages} aria-label="Document locations"><div className={styles.sectionHeading}><div><p className={styles.sectionKicker}>DOCUMENT LOCATIONS</p><h2>Locations</h2></div></div><DocumentLocations selectedIds={locationIds} onChange={setLocationIds} /><button className={styles.save} disabled={busy} onClick={saveLocations}>Save locations</button>{notice && <p className={notice.kind === 'error' ? styles.error : styles.success} role={notice.kind === 'error' ? 'alert' : 'status'}>{notice.text}</p>}</section>
        <section className={styles.pages}><div className={styles.sectionHeading}><div><p className={styles.sectionKicker}>IMAGE MANAGEMENT</p><h2>Scanned pages</h2></div><span className={styles.count}>{pagesRequest.data?.length ?? '—'} pages</span></div>{!pagesRequest.data ? <p role={pagesRequest.error ? 'alert' : 'status'}>{pagesRequest.error?.message || 'Loading pages…'}</p> : pagesRequest.data.length === 0 ? <p>This document has no scanned pages.</p> : <ul>{orderPages(pagesRequest.data).map(image => <li key={image.id}><div className={styles.pageInfo}><ProtectedImage className={styles.pageThumbnail} src={image.thumbnail_url} alt={`Thumbnail of ${pageLabel(image)}`} loading="lazy" /><span className={styles.pageNumber}>{pageLabel(image)}</span><label>Page label<input value={pageLabels[image.id] ?? image.page_label ?? ''} onChange={event => setPageLabels({ ...pageLabels, [image.id]: event.target.value })} /></label><button disabled={busy} onClick={() => savePageLabel(image)}>Save label</button></div><button disabled={busy} className={styles.danger} onClick={() => removePage(image)}>Delete page</button></li>)}</ul>}</section>
      </>}
    </>}
  </div>
}
