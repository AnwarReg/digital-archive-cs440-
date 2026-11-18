import { useCallback, useState } from 'react'
import { PhotoLightbox } from './PlaceDetail'
import ProtectedImage from './ProtectedImage'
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
export default function EditorGallery({ photos, name, selectedId, onSelect }) {
  const [expanded, setExpanded] = useState(false)
  const index = Math.max(0, photos.findIndex(photo => photo.id === selectedId))
  const photo = photos[index]
  if (!photo) return <p>No saved photos. Add photos to start this gallery.</p>
  return <div className={styles.gallery}>
    <Preview key={photo.id} photo={photo} alt={photo.caption || `${name}, photo ${index + 1}`} />
    <div className={styles.toolbar}>
      <p>{photo.caption || `Photo ${index + 1}`} <span>· {index + 1} of {photos.length}</span></p>
      <button type="button" onClick={() => setExpanded(true)}>Enlarge preview</button>
    </div>
    {expanded && <PhotoLightbox photo={photo} index={index} total={photos.length} name={name} allowZoom
      onPrevious={() => { if (index > 0) onSelect(photos[index - 1].id) }}
      onNext={() => { if (index < photos.length - 1) onSelect(photos[index + 1].id) }} onClose={() => setExpanded(false)} />}
  </div>
}
