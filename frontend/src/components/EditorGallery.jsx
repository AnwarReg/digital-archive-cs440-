import { useCallback, useState } from 'react'
import { PhotoLightbox } from './PlaceDetail'
import ProtectedImage from './ProtectedImage'
import ViewportItem from './ViewportItem'
import styles from './EditorGallery.module.css'

function Preview({ photo, alt }) {
  const [state, setState] = useState('loading')
  const failed = useCallback(() => setState('failed'), [])
  return <div className={styles.stage}>
    {state === 'loading' && <p role="status">Loading preview…</p>}
    {state === 'failed' ? <p role="status">Preview unavailable. Select another photo or reopen this preview to retry.</p>
      : <ProtectedImage src={photo.image_url} alt={alt} onLoad={() => setState('loaded')} onError={failed} />}
  </div>
}

// Reuse the reader's native modal and protected image transport in both editors.
export default function EditorGallery({ photos, name, selectedId, onSelect, onDelete, disabled = false, deleting = false, selectionDisabled = false }) {
  const [expanded, setExpanded] = useState(false)
  const index = Math.max(0, photos.findIndex(photo => photo.id === selectedId))
  const photo = photos[index]
  if (!photo) return <p>No saved photos. Add photos to start this gallery.</p>
  return <div className={styles.gallery}>
    <Preview key={photo.id} photo={photo} alt={photo.caption || `${name}, photo ${index + 1}`} />
    <div className={styles.toolbar}>
      <p>{photo.caption || `Photo ${index + 1}`} <span>· {index + 1} of {photos.length}</span></p>
      {photos.length > 30 && <label className={styles.jump}>Choose image
        <select value={photo.id} disabled={deleting || selectionDisabled} onChange={event => onSelect(Number(event.target.value))}>
          {photos.map((image, i) => <option key={image.id} value={image.id}>{image.caption || `Photo ${i + 1}`}</option>)}
        </select>
      </label>}
      <button type="button" onClick={() => setExpanded(true)}>Enlarge preview</button>
      {onDelete && <button type="button" disabled={disabled} onClick={() => onDelete(photo)}>{deleting ? 'Deleting…' : 'Delete selected photo'}</button>}
    </div>
    <ul className={styles.thumbnails} aria-label={`Choose a photo of ${name}`}>{photos.map((image, i) => <ViewportItem key={image.id} enabled={photos.length > 30} estimateHeight={116} pinned={i === index}>
      {() =>
      <button type="button" aria-pressed={i === index} aria-label={`Preview ${image.caption || `photo ${i + 1}`}`} disabled={deleting || selectionDisabled} onClick={() => onSelect(image.id)}>
        <ProtectedImage src={image.thumbnail_url} alt="" loading="lazy" /><span>{image.caption || `Photo ${i + 1}`}</span>
      </button>}
    </ViewportItem>)}</ul>
    {expanded && <PhotoLightbox photo={photo} index={index} total={photos.length} name={name}
      onPrevious={() => { if (index > 0) onSelect(photos[index - 1].id) }}
      onNext={() => { if (index < photos.length - 1) onSelect(photos[index + 1].id) }} onClose={() => setExpanded(false)} />}
  </div>
}
