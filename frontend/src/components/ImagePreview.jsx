import { useEffect, useRef } from 'react'
import { extensionOf } from '../services/uploadQueue'
import { useRotatedImageUrl } from '../hooks/useRotatedImageUrl'
import styles from './UploadPages.module.css'

// A large view of one tray image, so similar pages can be told apart before arranging them.
// Arrow keys step through the tray; while the order can still change, the image can be moved too.
export default function ImagePreview({ queue, itemKey, onShow, onClose, itemLabel = 'Page' }) {
  const dialog = useRef(null)
  // A modal <dialog> traps focus and closes on Esc without extra code.
  useEffect(() => { dialog.current?.showModal() }, [])

  const { items, editable } = queue
  const index = items.findIndex(item => item.key === itemKey)
  const item = items[index]
  const previewUrl = useRotatedImageUrl(item?.url, item?.preparation?.rotation || 0)
  if (!item) return null
  const name = item.file.name
  const close = () => dialog.current?.close()
  const show = to => { if (to >= 0 && to < items.length) onShow(items[to].key) }

  return <dialog ref={dialog} className={styles.preview} aria-label={`Preview of ${name}`} onClose={onClose}
    // A click on the backdrop lands on the dialog itself; clicks inside land on its children.
    onClick={event => { if (event.target === dialog.current) close() }}
    onKeyDown={event => {
      if (event.key === 'ArrowLeft') { event.preventDefault(); show(index - 1) }
      if (event.key === 'ArrowRight') { event.preventDefault(); show(index + 1) }
    }}>
    <div className={styles.previewBar}>
      <p><strong>{itemLabel} {item.position ?? index + 1}</strong> of {items.length} · <span title={name}>{name}</span></p>
      <button type="button" className={styles.previewClose} aria-label="Close preview" onClick={close}>×</button>
    </div>
    <div className={styles.previewStage}>
      {item.url
        ? previewUrl && <img src={previewUrl} alt={`${itemLabel} ${index + 1}: ${name}`} />
        : <p className={styles.previewMissing}>{extensionOf(name).toUpperCase() || 'This'} files cannot be shown in the browser.<br /><small>Check the file name to tell it apart.</small></p>}
    </div>
    <div className={styles.previewControls}>
      <button type="button" disabled={index === 0} onClick={() => show(index - 1)}>← Previous image</button>
      {editable && <div className={styles.previewMove}>
        <button type="button" disabled={index === 0} onClick={() => queue.move(item.key, index - 1)}>Move earlier</button>
        <button type="button" disabled={index === items.length - 1} onClick={() => queue.move(item.key, index + 1)}>Move later</button>
      </div>}
      <button type="button" disabled={index === items.length - 1} onClick={() => show(index + 1)}>Next image →</button>
    </div>
  </dialog>
}
