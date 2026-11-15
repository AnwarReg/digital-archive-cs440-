import { useRef, useState } from 'react'
import { locationsApi } from '../services/locationsApi'
import { useLeaveWarning } from '../hooks/useLeaveWarning'
import EditorGallery from './EditorGallery'

export default function LocationPhotoEditor({ location, disabled, onChange, onBusy }) {
  const [selectedId, setSelectedId] = useState(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)
  const pending = useRef(false)
  const photos = [...location.images].sort((a, b) => a.position - b.position || a.id - b.id)
  useLeaveWarning(busy)
  async function remove(photo) {
    if (pending.current || disabled) return
    if (!window.confirm(`Delete ${photo.caption || 'this photo'} from “${location.name}”? This cannot be undone.`)) return
    pending.current = true; setBusy(true); onBusy(true); setNotice(null)
    try {
      await locationsApi.deleteImage(location.id, photo.id)
      const index = photos.findIndex(image => image.id === photo.id)
      const remaining = photos.filter(image => image.id !== photo.id)
      setSelectedId(remaining[Math.min(index, remaining.length - 1)]?.id ?? null)
      onChange({ ...location, images: remaining })
      setNotice({ text: 'Photo deleted.', error: false })
    } catch (error) {
      setNotice({ text: `Photo was not deleted. ${error.message} Retry Delete selected photo.`, error: true })
    } finally { pending.current = false; setBusy(false); onBusy(false) }
  }
  return <section aria-label="Saved location photos" aria-busy={busy}>
    <h3>Saved photographs · {photos.length}</h3>
    <p>Preview and delete existing photographs here. Deletions are saved immediately.</p>
    <EditorGallery photos={photos} name={location.name} selectedId={selectedId} onSelect={setSelectedId}
      onDelete={remove} disabled={disabled || busy} deleting={busy} />
    {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
  </section>
}
