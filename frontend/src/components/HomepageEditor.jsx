import { useEffect, useState } from 'react'
import { useLeaveWarning } from '../hooks/useLeaveWarning'
import { HOME_TEXT_FIELDS, HOME_TEXT_LIMITS, HOME_TEXT_SECTIONS, changedHomeText, homeText } from '../services/homeText'
import { getHomeTextConfig, saveHomeText } from '../services/site'
import styles from './HomepageEditor.module.css'

const valuesFrom = texts => Object.fromEntries(HOME_TEXT_FIELDS.map(field => [field.key, homeText(texts, field.key)]))
const when = iso => iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : null

// The editor area's Homepage page: change the homepage's headings and text, section by section.
// Every piece starts with what the homepage shows now; "Use original" puts back the site's own wording.
export default function HomepageEditor() {
  const [saved, setSaved] = useState(null)
  const [values, setValues] = useState(null)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [busy, setBusy] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    getHomeTextConfig({ signal: controller.signal })
      .then(config => { setSaved(config); setValues(valuesFrom(config.texts)); setError(null) })
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message) })
    return () => controller.abort()
  }, [attempt])

  const dirty = Boolean(saved && values) && JSON.stringify(changedHomeText(values)) !== JSON.stringify(changedHomeText(valuesFrom(saved.texts)))
  useLeaveWarning(dirty || busy)

  async function save(event) {
    event.preventDefault()
    setBusy(true); setNotice(null)
    try {
      const config = await saveHomeText(changedHomeText(values))
      setSaved(config); setValues(valuesFrom(config.texts))
      setNotice({ text: 'Saved. The homepage now shows this text.', error: false })
    } catch (failure) { setNotice({ text: `${failure.message} Your changes are still here; try again.`, error: true }) }
    finally { setBusy(false) }
  }

  return <div className={styles.page}>
    <p className={styles.eyebrow}>PUBLIC SITE</p>
    <h1>Homepage</h1>
    <p className={styles.lead}>Change the headings and text on the homepage. Anything you leave as it is keeps the original wording. In a heading, press Enter to start a new line.</p>
    {error && <p className={styles.error} role="alert">{error} <button type="button" onClick={() => setAttempt(value => value + 1)}>Retry</button></p>}
    {!values && !error && <p role="status">Loading the homepage text…</p>}
    {values && <form onSubmit={save} aria-label="Homepage text">
      <div className={styles.toolbar}>
        <a href="/" target="_blank" rel="noreferrer">View the homepage ↗</a>
        {saved.updated_at && <span>Last changed {when(saved.updated_at)}{saved.updated_by ? ` by ${saved.updated_by}` : ''}</span>}
      </div>
      {HOME_TEXT_SECTIONS.map(section => <fieldset key={section.title} className={styles.section}>
        <legend>{section.title}</legend>
        {section.fields.map(field => {
          const value = values[field.key]
          const changed = value.trim() !== field.original
          const set = next => { setValues(current => ({ ...current, [field.key]: next })); setNotice(null) }
          const limit = HOME_TEXT_LIMITS[field.kind]
          return <div key={field.key} className={styles.field}>
            <label htmlFor={`home-${field.key}`}>{field.label}
              {changed && <span className={styles.changed}>Changed</span>}</label>
            {field.kind === 'line'
              ? <input id={`home-${field.key}`} type="text" value={value} maxLength={limit} disabled={busy} onChange={event => set(event.target.value)} />
              : <textarea id={`home-${field.key}`} value={value} maxLength={limit} rows={field.kind === 'title' ? 2 : 4} disabled={busy} onChange={event => set(event.target.value)} />}
            {changed && <button type="button" className={styles.original} disabled={busy} onClick={() => set(field.original)}
              title={field.original}>Use original</button>}
          </div>
        })}
      </fieldset>)}
      <div className={styles.actions}>
        <button type="submit" className={styles.primary} disabled={busy || !dirty}>{busy ? 'Saving…' : 'Save homepage'}</button>
        {dirty && <button type="button" disabled={busy} onClick={() => { setValues(valuesFrom(saved.texts)); setNotice(null) }}>Discard changes</button>}
        {notice && <p role={notice.error ? 'alert' : 'status'} className={notice.error ? styles.error : styles.saved}>{notice.text}</p>}
      </div>
    </form>}
  </div>
}
