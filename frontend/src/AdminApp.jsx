import { useEffect, useRef, useState } from 'react'
import SiteNav from './components/SiteNav'
import { confirmLeave } from './hooks/useLeaveWarning'
import UploadPages from './components/UploadPages'
import EditFiles from './components/EditFiles'
import LocationPage, { LocationsList } from './components/LocationPage'
import OcrExamplesPage from './components/OcrExamplesPage'
import HomepageEditor from './components/HomepageEditor'
import { getSiteConfig, updateSite } from './services/site.js'
import styles from './App.module.css'

// The editor area (/admin/) is a separate entry from the public reader, so the
// public site can open to readers later (#74) without carrying any edit controls.
const ADMIN_NAV = [['upload', 'Add documents'], ['edit', 'Edit files'], ['locations', 'Places'], ['examples', 'OCR examples'], ['homepage', 'Homepage']]
const TITLES = { upload: 'Add documents', edit: 'Edit files', locations: 'Places', location: 'Places', examples: 'OCR examples', homepage: 'Homepage' }

function readRoute() { return Object.fromEntries(new URLSearchParams(window.location.hash.slice(1))) }

export default function AdminApp() {
  const [route, setRoute] = useState(readRoute)
  const shown = useRef(route)
  const [site, setSite] = useState(null)
  const [siteError, setSiteError] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    getSiteConfig({ signal: controller.signal })
      .then(setSite)
      .catch(err => { if (err.name !== 'AbortError') setSiteError('Could not load archive status') })
    return () => controller.abort()
  }, [])

  async function toggleVisibility() {
    if (!site) return
    const next = !site.public_read
    const confirmed = window.confirm(
      next
        ? 'Make the archive public? Anyone will be able to read documents and search without signing in.'
        : 'Make the archive private? Only approved editors will be able to access it.'
    )
    if (!confirmed) return
    try {
      const updated = await updateSite(next)
      setSite(updated)
      setSiteError(null)
    } catch (err) {
      setSiteError(err.message || 'Failed to update archive visibility')
    }
  }

  useEffect(() => {
    const handle = event => {
      const next = readRoute()
      const leaving = next.view !== shown.current.view || next.id !== shown.current.id
      if (leaving && !confirmLeave()) {
        // Stay on this screen: put its address back without another hashchange.
        window.history.replaceState(null, '', event.oldURL)
        return
      }
      if (leaving) window.scrollTo(0, 0)
      shown.current = next
      setRoute(next)
    }
    window.addEventListener('hashchange', handle)
    return () => window.removeEventListener('hashchange', handle)
  }, [])
  const view = route.view || 'upload'
  useEffect(() => { document.title = `${TITLES[view] ? `${TITLES[view]} · ` : ''}Editor area | A Digital Archive` }, [view])
  return <><a className={styles.skipLink} href="#main-content" onClick={event => { event.preventDefault(); document.getElementById('main-content').focus() }}>Skip to content</a>
    <header className={styles.header}>
      <a className={styles.brand} href="#view=upload"><span className={styles.brandMark} aria-hidden="true">DA</span><span>Trans-Atlantic Slave Trade<small>Editor area</small></span></a>
      <span className={styles.headerNote}>Changes here appear on the public archive<br /><a href="/">View the public archive →</a></span>
      {site !== null && (
        <span className={styles.visibilityStatus}>
          {site.public_read ? 'Public' : 'Private'}
          {' · '}
          <button onClick={toggleVisibility}>
            {site.public_read ? 'Make private…' : 'Make public…'}
          </button>
          {site.updated_by && <small> Last changed by {site.updated_by}</small>}
        </span>
      )}
      {siteError && <span className={styles.siteError}>{siteError}</span>}
    </header>
    <SiteNav items={ADMIN_NAV} view={view === 'location' ? 'locations' : view} label="Editor navigation" />
    <main id="main-content" tabIndex={-1}>{view === 'upload' ? <UploadPages route={route} key={route.id} />
      : view === 'edit' ? <EditFiles route={route} key={route.id || 'list'} />
        : view === 'locations' ? <LocationsList editable />
          : view === 'location' ? <LocationPage id={route.id} key={route.id || 'missing'} editable />
            : view === 'examples' ? <OcrExamplesPage />
            : view === 'homepage' ? <HomepageEditor />
            : <div className={styles.empty}><h1>Page not found</h1><a href="#view=upload">Return to the editor area</a></div>}</main>
    <footer className={styles.footer}><strong>Trans-Atlantic Slave Trade</strong><p>CS 440 · Editor area</p></footer></>
}
