import { useState } from 'react'
import { ACCEPT_ATTRIBUTE, extensionOf } from '../services/uploadQueue'
import ImagePreview from './ImagePreview'
import PageImageEditor from './PageImageEditor'
import { useRotatedImageUrl } from '../hooks/useRotatedImageUrl'
import styles from './UploadPages.module.css'

const STATUS_LABELS = { queued: 'Waiting', uploading: 'Uploading', uploaded: 'Uploaded', existing: 'Already uploaded', failed: 'Failed' }
const TILE = 'application/x-archive-tile'
const hasFiles = event => [...event.dataTransfer.types].includes('Files')

function Tile({ item, index, total, queue, dragging, onDragStart, onDragEnd, onDropAt, onOpen, onPrepare, captions, allowPreparation }) {
  const [over, setOver] = useState(false)
  const name = item.file.name
  const editable = queue.editable
  const percent = Math.round(item.progress * 100)
  const previewUrl = useRotatedImageUrl(item.url, item.preparation?.rotation || 0)
  return <li className={[styles.tile, styles[item.status], over ? styles.dropTarget : '', dragging ? styles.lifted : ''].join(' ')}
    draggable={editable}
    onDragStart={event => { event.dataTransfer.setData(TILE, item.key); event.dataTransfer.effectAllowed = 'move'; onDragStart(item.key) }}
    onDragEnd={onDragEnd}
    onDragOver={event => { if (editable && !hasFiles(event)) { event.preventDefault(); setOver(true) } }}
    onDragLeave={() => setOver(false)}
    onDrop={event => {
      setOver(false)
      if (hasFiles(event)) return
      event.preventDefault()
      event.stopPropagation()
      onDropAt(event.dataTransfer.getData(TILE), index)
    }}>
    <div className={styles.thumb} role="button" tabIndex={0} aria-label={`View ${name} larger`} title="Click to view larger"
      onClick={onOpen} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen() } }}>
      {item.url
        ? previewUrl && <img src={previewUrl} alt={`Preview of ${name}`} loading="lazy" decoding="async" draggable="false" />
        : <span className={styles.noPreview}>{extensionOf(name).toUpperCase() || 'FILE'}<small>No preview</small></span>}
      <span className={styles.pageNumber}>{item.position ?? index + 1}</span>
      {item.status !== 'ready' && <span className={styles.tileState}>
        {item.status === 'uploading' ? `${percent}%` : STATUS_LABELS[item.status]}
      </span>}
    </div>
    <span className={styles.fileName} title={name}>{name}</span>
    {allowPreparation && (item.preparation?.crop || item.preparation?.split || item.preparation?.rotation) && <span className={styles.preparationState}>Prepared for upload: {[item.preparation.rotation && `rotate ${item.preparation.rotation}°`, item.preparation.crop && 'crop', item.preparation.split && 'split into 2 pages'].filter(Boolean).join(' + ')}</span>}
    {captions && <label className={styles.photoCaption}>Caption (optional)
      <input type="text" value={item.caption || ''} disabled={!editable} aria-label={`Caption for ${name}`}
        onChange={event => queue.caption(item.key, event.target.value)} />
    </label>}
    {item.status !== 'ready' && <progress max="100" value={percent} aria-label={`Upload progress for ${name}`} />}
    {item.error && <span className={styles.tileError}>{item.error}</span>}
    {editable && <div className={styles.tileControls}>
      {allowPreparation && item.url && <button type="button" className={styles.tileWideControl} onClick={onPrepare}>Crop / split / rotate</button>}
      {allowPreparation && (item.preparation?.crop || item.preparation?.split || item.preparation?.rotation) && <button type="button" className={styles.tileWideControl} onClick={() => queue.clearPreparation(item.key)}>Clear adjustments</button>}
      <button type="button" aria-label={`Move ${name} earlier`} disabled={index === 0} onClick={() => queue.move(item.key, index - 1)}>←</button>
      <button type="button" aria-label={`Move ${name} later`} disabled={index === total - 1} onClick={() => queue.move(item.key, index + 1)}>→</button>
      <button type="button" aria-label={`Remove ${name}`} onClick={() => queue.remove(item.key)}>×</button>
    </div>}
  </li>
}

// The images for one document, in reading order. Drag tiles (or use the arrows) to arrange them.
export default function PageTray({ queue, heading = 'Images', captions = false, allowPreparation = true }) {
  const [dragKey, setDragKey] = useState(null)
  const [dropping, setDropping] = useState(false)
  const [viewing, setViewing] = useState(null)
  const [preparing, setPreparing] = useState(null)
  const [savedAdjustment, setSavedAdjustment] = useState(null)
  const { items, editable, counts } = queue
  const saved = (counts.uploaded || 0) + (counts.existing || 0)
  const started = items.some(item => item.status !== 'ready')

  return <div className={styles.tray}
    onDragOver={event => { if (editable && hasFiles(event)) { event.preventDefault(); setDropping(true) } }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDropping(false) }}
    onDrop={event => { if (hasFiles(event)) { event.preventDefault(); setDropping(false); if (editable) queue.add(event.dataTransfer.files) } }}>
    <div className={styles.trayHeading}>
      <h2>{heading}</h2>
      <p role="status" aria-live="polite">
        {!items.length ? 'None yet'
          : started ? `${saved} of ${items.length} saved${counts.uploading ? ` · ${counts.uploading} uploading` : ''}${counts.failed ? ` · ${counts.failed} failed` : ''}`
            : `${items.length} ${items.length === 1 ? 'image' : 'images'} · drag to reorder`}
      </p>
    </div>

    {editable && <label className={`${styles.dropZone} ${dropping ? styles.dragging : ''} ${items.length ? styles.compact : ''}`}>
      <strong>{items.length ? 'Add more images' : 'Drop images here'}</strong>
      <span>{items.length ? 'or choose files' : 'or choose files · JPEG, PNG, or NEF · they upload in the order shown'}</span>
      <input type="file" multiple accept={ACCEPT_ATTRIBUTE} onChange={event => { queue.add(event.target.files); event.target.value = '' }} />
    </label>}

    {queue.skipped.length > 0 && <div className={styles.notice} role="alert">
      <p>{queue.skipped.length} {queue.skipped.length === 1 ? 'file was' : 'files were'} left out:</p>
      <ul>{queue.skipped.map(file => <li key={file.name}>{file.name}: {file.reason}</li>)}</ul>
    </div>}

    {items.length > 0 && <>
      {editable && items.length > 1 && <div className={styles.trayTools}>
        <button type="button" onClick={queue.sort}>Sort by file name</button>
        <button type="button" onClick={queue.clear}>Remove all</button>
      </div>}
      <ol className={styles.tiles}>{items.map((item, index) => <Tile key={item.key} item={item} index={index} total={items.length}
        queue={queue} dragging={dragKey === item.key}
        onDragStart={setDragKey} onDragEnd={() => setDragKey(null)}
        onDropAt={(key, to) => { if (key) queue.move(key, to); setDragKey(null) }}
        onOpen={() => setViewing(item.key)} onPrepare={() => setPreparing(item.key)} captions={captions} allowPreparation={allowPreparation} />)}</ol>
    </>}
    {preparing && items.find(item => item.key === preparing)?.url && <PageImageEditor
      key={preparing} image={items.find(item => item.key === preparing)} sourceUrl={items.find(item => item.key === preparing).url}
      initialCrop={items.find(item => item.key === preparing).preparation?.crop}
      initialSplit={items.find(item => item.key === preparing).preparation?.split}
      initialRotation={items.find(item => item.key === preparing).preparation?.rotation}
      onApply={(kind, item, value) => { if (kind === 'rotate') queue.prepareRotation(item.key, value); else queue.prepare(item.key, kind, value); setSavedAdjustment({ key: item.key, message: 'Adjustment saved. Continue here or switch to another image.' }); return true }}
      savedMessage={savedAdjustment?.key === preparing ? savedAdjustment.message : null}
      onPrevious={items.findIndex(item => item.key === preparing) > 0 ? () => setPreparing(items[items.findIndex(item => item.key === preparing) - 1].key) : null}
      onNext={items.findIndex(item => item.key === preparing) < items.length - 1 ? () => setPreparing(items[items.findIndex(item => item.key === preparing) + 1].key) : null}
      onClose={() => setPreparing(null)} busy={queue.busy} />}
    {viewing && <ImagePreview queue={queue} itemKey={viewing} onShow={setViewing} onClose={() => setViewing(null)} itemLabel={captions ? 'Photo' : 'Page'} />}
  </div>
}
