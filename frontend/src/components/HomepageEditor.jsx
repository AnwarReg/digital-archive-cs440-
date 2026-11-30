import { useEffect, useRef, useState } from 'react'
import { useLeaveWarning } from '../hooks/useLeaveWarning'
import { HOME_IMAGE_MAX_BYTES, HOME_IMAGE_TYPES, HOME_IMAGES, HOME_TEXT_FIELD, HOME_TEXT_FIELDS, HOME_TEXT_LIMITS, changedHomeText, homeText } from '../services/homeText'
import { getHomeTextConfig, removeHomeImage, saveHomeText, uploadHomeImage } from '../services/site'
import EditorPageHeading from './EditorPageHeading'
import HomeShowcase from './HomeShowcase'
import { HomeEditing, HomeText, showSavedHomeContent } from './HomeContent'
import SiteNav from './SiteNav'
import { NAV_ITEMS, SiteFooter, SiteHeader } from './SiteChrome'
import './auth.css'
import styles from './HomepageEditor.module.css'

const valuesFrom = texts => Object.fromEntries(HOME_TEXT_FIELDS.map(field => [field.key, homeText(texts, field.key)]))
const when = iso => iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : null
const sameText = (a, b) => JSON.stringify(changedHomeText(a)) === JSON.stringify(changedHomeText(b))

// The editor area's Homepage page: the homepage itself, with every piece of text editable in place
// and a Change button on each picture. Nothing reaches readers until "Save homepage".
export default function HomepageEditor() {
  const [saved, setSaved] = useState(null)
  const [values, setValues] = useState(null)
  // Pictures chosen but not saved yet, by place: { file, url } or { original: true }.
  const [pending, setPending] = useState({})
  const [focused, setFocused] = useState(null)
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

  // Previews of chosen pictures live in memory until saved or discarded.
  const previews = useRef(pending)
  useEffect(() => { previews.current = pending }, [pending])
  useEffect(() => () => Object.values(previews.current).forEach(item => item.url && URL.revokeObjectURL(item.url)), [])
  function forgetPicture(slot) {
    setPending(current => {
      if (current[slot]?.url) URL.revokeObjectURL(current[slot].url)
      const next = { ...current }; delete next[slot]; return next
    })
  }

  const textChanged = Boolean(saved && values) && !sameText(values, valuesFrom(saved.texts))
  const dirty = textChanged || Object.keys(pending).length > 0
  useLeaveWarning(dirty || busy)
  const tooLong = values ? HOME_TEXT_FIELDS.filter(field => values[field.key].trim().length > HOME_TEXT_LIMITS[field.kind]) : []

  function changeImage(slot, file) {
    setNotice(null)
    if (!file) {
      // Undo a picture chosen here, or put the site's own picture back on save.
      if (saved.images?.[slot] && !pending[slot]?.original) {
        forgetPicture(slot)
        setPending(current => ({ ...current, [slot]: { original: true } }))
      } else forgetPicture(slot)
      return
    }
    if (!HOME_IMAGE_TYPES.includes(file.type)) { setNotice({ text: 'Choose a JPEG or PNG picture.', error: true }); return }
    if (file.size > HOME_IMAGE_MAX_BYTES) { setNotice({ text: 'That picture is larger than 20 MB. Choose a smaller copy.', error: true }); return }
    forgetPicture(slot)
    setPending(current => ({ ...current, [slot]: { file, url: URL.createObjectURL(file) } }))
  }

  async function save() {
    setBusy(true); setNotice(null)
    try {
      // Pictures first, one at a time; a failure keeps the ones not saved yet.
      for (const [slot, change] of Object.entries(pending)) {
        setSaved(change.file ? await uploadHomeImage(slot, change.file) : await removeHomeImage(slot))
        forgetPicture(slot)
      }
      const config = await saveHomeText(changedHomeText(values))
      setSaved(config); setValues(valuesFrom(config.texts)); showSavedHomeContent(config)
      setNotice({ text: 'Saved. The homepage now looks like this.', error: false })
    } catch (failure) { setNotice({ text: `${failure.message} Your other changes are still here; try again.`, error: true }) }
    finally { setBusy(false) }
  }

  function discard() {
    Object.keys(pending).forEach(forgetPicture)
    setValues(valuesFrom(saved.texts)); setNotice(null)
  }

  const images = saved ? Object.fromEntries(Object.keys(HOME_IMAGES).map(slot => [slot,
    pending[slot] ? pending[slot].url || null : saved.images?.[slot] || null])) : {}
  const editing = values && {
    texts: values, images, busy,
    focus: setFocused,
    change: (key, value) => { setValues(current => ({ ...current, [key]: value })); setNotice(null) },
    changeImage,
  }
  const field = focused && HOME_TEXT_FIELD[focused]
  const value = field && values[field.key]
  const limit = field && HOME_TEXT_LIMITS[field.kind]

  return <div className={styles.page}>
    <div className={styles.intro}>
      <EditorPageHeading eyebrow="PUBLIC SITE" title="Homepage"
        description="This is the homepage as readers see it. Click any outlined text to change it, and use the buttons on a picture to replace it. In a heading, press Enter to start a new line." />
      {saved?.updated_at && <p className={styles.lastChanged}>Last changed {when(saved.updated_at)}{saved.updated_by ? ` by ${saved.updated_by}` : ''} · <a href="/" target="_blank" rel="noreferrer">View the homepage ↗</a></p>}
    </div>
    {error && <p className={styles.error} role="alert">{error} <button type="button" onClick={() => setAttempt(current => current + 1)}>Retry</button></p>}
    {!values && !error && <p className={styles.loading} role="status">Loading the homepage…</p>}
    {values && <>
      <div className={styles.toolbar} role="region" aria-label="Homepage changes">
        <div className={styles.current}>
          {field ? <>
            <span><strong>{field.label}</strong> <small>{field.section}</small></span>
            <span className={value.trim().length > limit ? styles.error : styles.count}>{value.trim().length}/{limit}</span>
            {value.trim() !== field.original && <button type="button" disabled={busy} onClick={() => editing.change(field.key, field.original)}>Use original</button>}
          </> : <span>Click any outlined text on the page to change it.</span>}
        </div>
        <div className={styles.actions}>
          {notice && <p role={notice.error ? 'alert' : 'status'} className={notice.error ? styles.error : styles.saved}>{notice.text}</p>}
          {tooLong.length > 0 && <p role="alert" className={styles.error}>Too long: {tooLong.map(item => item.label).join(', ')}</p>}
          {dirty && <button type="button" disabled={busy} onClick={discard}>Discard changes</button>}
          <button type="button" className={styles.primary} disabled={busy || !dirty || tooLong.length > 0} onClick={save}>{busy ? 'Saving…' : 'Save homepage'}</button>
        </div>
      </div>
      {/* The preview is the real homepage: links and search stay put while editing. */}
      <div className={styles.preview} aria-label="Homepage preview" role="region"
        onClickCapture={event => { if (event.target.closest('a')) event.preventDefault() }}
        onSubmitCapture={event => event.preventDefault()}>
        <HomeEditing value={editing}>
          <div className="auth-account"><span className="auth-wordmark"><HomeText k="site_tagline" /></span></div>
          <SiteHeader />
          <HomeShowcase navigation={<SiteNav items={NAV_ITEMS} view="home" />} />
          <SiteFooter />
        </HomeEditing>
      </div>
    </>}
  </div>
}
