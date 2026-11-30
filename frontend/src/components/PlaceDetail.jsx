import { hasCoordinates, mapHref } from '../services/mapPlaces'
import EditFileLink from './EditFileLink'
import { useCallback, useEffect, useRef, useState } from 'react'
import ProtectedImage from './ProtectedImage'
import ScanViewer from './ScanViewer'
import styles from './PlaceDetail.module.css'

const Arrow = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-6-6 6 6-6 6" /></svg>

function GalleryImage({ src, alt }) {
  const [state, setState] = useState(null)
  const onError = useCallback(() => setState({ src, failed: true }), [src])
  const current = state?.src === src ? state : null
  if (current?.failed) return <span className={styles.imageMessage}>This photograph could not be loaded.</span>
  return <>
    {!current?.loaded && <span className={styles.imageMessage}>Loading photograph…</span>}
    <ProtectedImage src={src} alt={alt} className={styles.stageImage} onError={onError} onLoad={() => setState({ src, loaded: true })} />
  </>
}

export function PhotoLightbox({ photo, index, total, name, onPrevious, onNext, onClose, allowZoom = false }) {
  const dialog = useRef(null)
  useEffect(() => { dialog.current.showModal() }, [])
  return <dialog ref={dialog} className={styles.lightbox} aria-label={`Photographs of ${name}`} onClose={onClose}
    onClick={event => { if (event.target === dialog.current) dialog.current.close() }}
    onKeyDown={event => {
      if (allowZoom && event.target.closest('[aria-label="Scanned page viewer"]')) return
      if (event.key === 'ArrowLeft') { event.preventDefault(); onPrevious() }
      if (event.key === 'ArrowRight') { event.preventDefault(); onNext() }
    }}>
    <header className={styles.lightboxHeader}><p>{name} <span>· {index + 1} of {total}</span></p><button type="button" onClick={() => dialog.current.close()} aria-label="Close photograph viewer">Close ×</button></header>
    <div className={`${styles.lightboxStage} ${allowZoom ? styles.zoomStage : ''}`}>
      {allowZoom
        ? <ScanViewer src={photo.image_url} alt={photo.caption || `Page ${index + 1} of ${name}`} pager={{ index, total, onPrevious, onNext }} />
        : <GalleryImage src={photo.image_url} alt={photo.caption || `Photograph ${index + 1} of ${name}`} />}
    </div>
    <footer className={styles.lightboxFooter}>
      {!allowZoom && <button type="button" disabled={index === 0} onClick={onPrevious}>← Previous</button>}
      <p>{photo.caption || `Photograph ${index + 1}`}</p>
      {!allowZoom && <button type="button" disabled={index === total - 1} onClick={onNext}>Next →</button>}
    </footer>
  </dialog>
}

// Thumbnail selection and enlarged viewing follow 21st.dev's thumbnail-image-viewer
// pattern, using the archive's protected images and native modal behavior.
function PlacePhotographs({ place, photos, onEdit }) {
  const [activeId, setActiveId] = useState(photos[0]?.id)
  const [expanded, setExpanded] = useState(false)
  const thumbnailButtons = useRef(new Map())
  const index = Math.max(0, photos.findIndex(photo => photo.id === activeId))
  const photo = photos[index]
  function show(next) { if (next >= 0 && next < photos.length) setActiveId(photos[next].id) }
  if (!photo) return <section className={styles.noPhotos} aria-labelledby="place-photos-heading">
    <svg viewBox="0 0 64 64" aria-hidden="true"><path d="M8 16h14l5-6h10l5 6h14v38H8V16Z" /><circle cx="32" cy="34" r="12" /><path d="M46 24h4" /></svg>
    <p className={styles.eyebrow}>A VISUAL RECORD</p>
    {onEdit ? <>
      <h2 id="place-photos-heading">Bring this place into view</h2>
      <p>No photographs have been added yet. Add views of the place to give these records more context.</p>
      <button type="button" onClick={onEdit}>Add photographs</button>
    </> : <><h2 id="place-photos-heading">Photographs</h2><p>No photographs of this place have been added yet.</p></>}
  </section>
  return <section className={styles.photoCollection} aria-labelledby="place-photos-heading">
    <div className={styles.photoToolbar}><h2 id="place-photos-heading">Photographs <span>{photos.length}</span></h2><span>{index + 1} / {photos.length}</span>{onEdit && <button type="button" onClick={onEdit}>Add photographs</button>}</div>
    <figure className={styles.featurePhoto}>
      <button type="button" className={styles.photoStage} onClick={() => setExpanded(true)} aria-label={`Enlarge photograph ${index + 1} of ${place.name}`}>
        <GalleryImage src={photo.image_url} alt={photo.caption || `Photograph ${index + 1} of ${place.name}`} />
        <span className={styles.enlargeHint}>↗ Enlarge photograph</span>
      </button>
      <figcaption><span>{photo.caption || `Photograph ${index + 1} of ${place.name}`}</span><span>Archive photograph</span></figcaption>
    </figure>
    {photos.length > 1 && <ul className={styles.filmstrip} aria-label="Choose a photograph">{photos.map((image, photoIndex) => <li key={image.id}>
      <button type="button" ref={element => { if (element) thumbnailButtons.current.set(image.id, element); else thumbnailButtons.current.delete(image.id) }}
        aria-pressed={photoIndex === index} aria-label={`Show photograph ${photoIndex + 1}${image.caption ? `: ${image.caption}` : ''}`}
        onClick={() => show(photoIndex)} onKeyDown={event => {
          const next = event.key === 'ArrowRight' ? photoIndex + 1 : event.key === 'ArrowLeft' ? photoIndex - 1 : null
          if (next == null || next < 0 || next >= photos.length) return
          event.preventDefault(); show(next); thumbnailButtons.current.get(photos[next].id)?.focus()
        }}>
        <ProtectedImage src={image.thumbnail_url} alt="" loading="lazy" />
        <span>{String(photoIndex + 1).padStart(2, '0')}</span>
      </button>
    </li>)}</ul>}
    {expanded && <PhotoLightbox photo={photo} index={index} total={photos.length} name={place.name}
      onPrevious={() => show(index - 1)} onNext={() => show(index + 1)} onClose={() => setExpanded(false)} />}
  </section>
}

// Without onEdit (the public reader) the page has no editing controls. Document links
// always open the public reader, which is also where the editor area sends them.
export default function PlaceDetail({ place, notice, onEdit, onDelete }) {
  const photos = [...place.images].sort((a, b) => a.position - b.position || a.id - b.id)
  const facts = [['Kind', place.kind], ['Region', place.region], ['Modern name', place.modern_name]]
  const placeMapHref = mapHref(place.id)
  if (place.latitude != null && place.longitude != null) facts.push(['Coordinates', `${place.latitude}, ${place.longitude}`])
  return <>
    <header className={styles.header}>
      <div><p className={styles.eyebrow}>PLACE IN THE ARCHIVE</p><h1>{place.name}</h1>
        {place.modern_name && <p className={styles.today}>Today: {place.modern_name}</p>}
        <p className={styles.recordCount}>{photos.length} {photos.length === 1 ? 'photograph' : 'photographs'}<span aria-hidden="true"> · </span>{place.documents.length} connected {place.documents.length === 1 ? 'writing' : 'writings'}</p>
      </div>
      <div className={styles.actions}>{hasCoordinates(place) && <a className={styles.mapLink} href={onEdit ? `/${placeMapHref}` : placeMapHref}>View on map →</a>}{onEdit && <><button type="button" onClick={onEdit}>Edit place</button><button type="button" className={styles.delete} onClick={onDelete}>Delete place</button></>}</div>
    </header>
    {notice && <p role="status" className={styles.notice}>{notice}</p>}
    <div className={styles.workspace}>
      <PlacePhotographs place={place} photos={photos} onEdit={onEdit} />
      <aside className={styles.about} aria-labelledby="place-details-heading">
        <p className={styles.eyebrow}>HISTORICAL CONTEXT</p><h2 id="place-details-heading">About this place</h2>
        <p className={styles.description}>{place.description || 'No description has been recorded for this place yet.'}</p>
        <dl>{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || 'Not recorded'}</dd></div>)}</dl>
      </aside>
    </div>
    <section className={styles.writings} aria-labelledby="place-documents-heading">
      <div className={styles.sectionHeader}><div><p className={styles.eyebrow}>FOLLOW THE RECORDS</p><h2 id="place-documents-heading">Writings connected to this place <span>{place.documents.length}</span></h2></div>{onEdit && <button type="button" onClick={onEdit}>Link documents</button>}</div>
      {place.documents.length ? <>
        <p className={styles.sectionIntroduction}>Open a writing to read its pages and explore the archival record.</p>
        <ul className={styles.recordGrid}>{place.documents.map(document => <li key={document.id}>
          <a href={`/#${new URLSearchParams({ view: 'document', id: document.id })}`} aria-label={`Read document ${document.reference}`}>
            <svg className={styles.documentIcon} viewBox="0 0 32 40" aria-hidden="true"><path d="M5 2h15l7 7v29H5V2Z" /><path d="M20 2v8h7M10 17h12M10 23h12M10 29h8" /></svg>
            <p>ARCHIVAL DOCUMENT</p><h3>{document.reference}</h3><span>Open writing <Arrow /></span>
          </a>
          {onEdit && <div className={styles.editAction}><EditFileLink id={document.id} reference={document.reference} /></div>}
        </li>)}</ul>
      </> : <div className={styles.emptyRecords}><h3>No writings linked yet</h3>{onEdit && <p>Connect documents that mention this place to help researchers follow its history through the archive.</p>}</div>}
    </section>
  </>
}
