import { useEffect, useId, useState } from 'react'
import { documentsApi } from '../services/documentsApi'
import styles from './LocationPage.module.css'

const PAGE_SIZE = 10

// Native checkboxes preserve keyboard and screen-reader behavior without a new UI dependency.
export default function LocationDocumentPicker({ selected, onChange, disabled }) {
  const searchId = useId()
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState(null)
  const term = query.trim()
  const requestKey = `${term}:${page}:${attempt}`
  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(() => {
      documentsApi.list({ q: term, page, page_size: PAGE_SIZE, sort: 'reference' }, { signal: controller.signal })
        .then(data => { if (!controller.signal.aborted) setState({ data, requestKey }) })
        .catch(error => { if (!controller.signal.aborted) setState({ error, requestKey }) })
    }, 200)
    return () => { clearTimeout(timer); controller.abort() }
  }, [term, page, requestKey])
  const current = state?.requestKey === requestKey ? state : null
  function toggle(document) {
    onChange(items => items.some(item => item.id === document.id)
      ? items.filter(item => item.id !== document.id || item.status === 'linked')
      : [...items, { id: document.id, reference: document.reference, status: 'selected', error: null }])
  }
  return <div className={styles.documentPicker}>
    <label htmlFor={searchId}>Search documents</label>
    <input id={searchId} type="search" value={query} disabled={disabled} placeholder="Search an archive reference, author, or subject…"
      onChange={event => { setQuery(event.target.value); setPage(1) }} />
    <div aria-live="polite">
      {!current && <p role="status" className={styles.sectionHint}>Loading documents…</p>}
      {current?.error && <div role="alert"><p>{current.error.message}</p><button type="button" disabled={disabled} onClick={() => setAttempt(value => value + 1)}>Retry document search</button></div>}
      {current?.data && <>
        {current.data.items.length ? <ul className={styles.documentChoices}>{current.data.items.map(document => {
          const chosen = selected.find(item => item.id === document.id)
          return <li key={document.id}><label>
            <input type="checkbox" checked={Boolean(chosen)} disabled={disabled || chosen?.status === 'linked'} onChange={() => toggle(document)} />
            <span><strong>{document.reference}</strong>{document.authors?.length > 0 && <small>{document.authors.join(', ')}</small>}</span>
            {chosen?.status === 'linked' && <small>Linked</small>}
          </label></li>
        })}</ul> : <p className={styles.sectionHint}>{term ? 'No documents match this search. Try another reference or phrase.' : 'No documents are available to link yet.'}</p>}
        {current.data.total > PAGE_SIZE && <nav className={styles.documentPages} aria-label="Document selection pages">
          <button type="button" disabled={disabled || page <= 1} onClick={() => setPage(value => value - 1)}>← Previous</button>
          <span>Page {page} of {Math.ceil(current.data.total / PAGE_SIZE)}</span>
          <button type="button" disabled={disabled || page * PAGE_SIZE >= current.data.total} onClick={() => setPage(value => value + 1)}>Next →</button>
        </nav>}
      </>}
    </div>
    <p className={styles.selectionCount} role="status">{selected.length} {selected.length === 1 ? 'document' : 'documents'} selected</p>
    {selected.length > 0 && <ul className={styles.selectedDocuments} aria-label="Selected documents">{selected.map(document => <li key={document.id}>
      <div><strong>{document.reference}</strong><span>{document.status === 'linked' ? 'Linked' : document.status === 'linking' ? 'Linking…' : document.status === 'failed' ? 'Link failed' : 'Will be linked when saved'}</span>
        {document.error && <p className={styles.linkError} role="alert">{document.error}</p>}
      </div>
      {document.status !== 'linked' && <button type="button" disabled={disabled} aria-label={`Remove ${document.reference} from selection`} onClick={() => toggle(document)}>Remove</button>}
    </li>)}</ul>}
  </div>
}
