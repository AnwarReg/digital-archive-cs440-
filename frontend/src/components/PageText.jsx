import { useEffect, useState } from 'react'
import styles from './PageText.module.css'

// Reading sizes for the transcript, in pixels; the reader's choice is remembered on this device.
const TEXT_SIZES = [16, 18, 21]
const SIZE_KEY = 'archive.transcriptTextSize'

function savedSize() {
  try {
    const size = Number(localStorage.getItem(SIZE_KEY))
    return TEXT_SIZES.includes(size) ? size : TEXT_SIZES[1]
  } catch {
    return TEXT_SIZES[1] // Storage can be blocked (private windows); the default still reads well.
  }
}

// Why a page has no text yet, from the document's text recognition job.
const WAITING = {
  pending: 'Text recognition is queued for this document. The transcription will appear here when it is ready.',
  processing: 'The pages are being read now. The transcription will appear here when it is ready.',
  failed: 'Text recognition failed for this document, so this page has no transcription yet.',
}

// The page's transcription beside its scan. Pointing at a line reports it through `onHoverLine`
// so the viewer can mark it; clicking (or Enter) pins it and asks the viewer to zoom to it.
export default function PageText({ page, label, ocrStatus, hoverLine, pinnedLine, onHoverLine, onPickLine }) {
  const lines = page.ocr_corrected ? [] : page.text_lines ?? []
  const positioned = lines.length > 0
  const text = positioned ? lines.map(line => line.text).join('\n') : page.ocr_text?.trim() ?? ''
  const [size, setSize] = useState(savedSize)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    try { localStorage.setItem(SIZE_KEY, String(size)) } catch { /* Not remembered; nothing else depends on it. */ }
  }, [size])
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1800)
    return () => window.clearTimeout(timer)
  }, [copied])

  const step = direction => setSize(current =>
    TEXT_SIZES[Math.min(TEXT_SIZES.length - 1, Math.max(0, TEXT_SIZES.indexOf(current) + direction))])
  async function copy() {
    try { await navigator.clipboard.writeText(text); setCopied(true) } catch { /* Clipboard refused: leave the button as it was. */ }
  }
  const shown = hoverLine ?? pinnedLine

  return <section className={styles.panel} aria-labelledby="page-text-heading">
    {/* One slim bar, so the lines and the scan keep the height. */}
    <header className={styles.head}>
      <h2 id="page-text-heading">Transcription</h2>
      <p className={styles.meta}>
        {text && <span className={styles.source} title={page.ocr_corrected ? 'Checked by an archive editor' : 'Read automatically, so it may contain mistakes. Check it against the scan.'}>
          <span className={page.ocr_corrected ? styles.checkedDot : styles.autoDot} aria-hidden="true" />
          {page.ocr_corrected ? 'Checked by an archive editor' : <>Read automatically<span className={styles.srOnly}>, so it may contain mistakes. Check it against the scan.</span></>}
        </span>}
        {[label, text && (positioned ? `${lines.length} ${lines.length === 1 ? 'line' : 'lines'}` : null)].filter(Boolean)
          .map((part, index) => <span key={part}>{(text || index > 0) && <span className={styles.dotSep} aria-hidden="true">·</span>}{part}</span>)}
      </p>
      {text && <div className={styles.toolGroup} role="toolbar" aria-label="Transcription tools">
        <button type="button" aria-label="Smaller text" title="Smaller text" disabled={size === TEXT_SIZES[0]} onClick={() => step(-1)}>A<span aria-hidden="true">−</span></button>
        <button type="button" aria-label="Larger text" title="Larger text" disabled={size === TEXT_SIZES.at(-1)} onClick={() => step(+1)}>A<span aria-hidden="true">+</span></button>
        <button type="button" className={styles.copy} onClick={copy}>{copied ? 'Copied ✓' : 'Copy text'}</button>
      </div>}
    </header>

    {text ? <>
      {positioned
        ? <ol className={styles.lines} style={{ fontSize: `${size}px` }} onMouseLeave={() => onHoverLine(null)}
          onKeyDown={event => { if (event.key === 'Escape' && pinnedLine != null) onPickLine(pinnedLine) }}>
          {lines.map((line, index) => <li key={index} tabIndex={0}
            className={[index === shown ? styles.active : '', index === pinnedLine ? styles.pinned : ''].join(' ')}
            aria-current={index === pinnedLine ? 'true' : undefined}
            onMouseEnter={() => onHoverLine(index)} onFocus={() => onHoverLine(index)} onBlur={() => onHoverLine(null)}
            onClick={() => onPickLine(index)}
            onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onPickLine(index) } }}>
            {line.text}
          </li>)}
        </ol>
        : <div className={styles.plain} style={{ fontSize: `${size}px` }}>{text.split(/\n{2,}/).map((part, index) => <p key={index}>{part}</p>)}</div>}

      {positioned && <p className={styles.hint}>Point at a line to find it on the scan. Click it to zoom in; Esc lets go.</p>}
    </> : <div className={styles.empty} role="status">
      <span className={styles.emptyMark} aria-hidden="true">¶</span>
      <p className={styles.emptyTitle}>{page.ocr_corrected ? 'This page has no transcript text.' : 'No transcription yet'}</p>
      <p>{page.ocr_corrected ? 'Checked by an archive editor.' : WAITING[ocrStatus] ?? 'This page has not been transcribed yet.'}</p>
    </div>}
  </section>
}
