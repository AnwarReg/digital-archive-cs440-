import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { HOME_IMAGES, HOME_TEXT_FIELD, homeText } from '../services/homeText'
import { loadHomeContent } from '../services/site'
import styles from './HomeContent.module.css'

// The homepage text and pictures editors can change, shared by the homepage, the header and
// footer of every page, and the signed-in band. On the editor's Homepage page the same pieces
// become editable in place: that page supplies its unsaved content and handlers through this context.
const EditingContext = createContext(null)
export const HomeEditing = EditingContext.Provider

// Everywhere else, what editors saved: loaded once per page and shared by every piece.
let saved = { texts: {}, images: {} }
let loading = null
const listeners = new Set()
function loadOnce() {
  loading ??= loadHomeContent().then(content => { saved = content; listeners.forEach(listener => listener(content)) }, () => {})
  return loading
}
// Tests start again from the server.
export function forgetSavedHomeContent() { saved = { texts: {}, images: {} }; loading = null }
// After a save, the rest of the page (the editor area's own header) shows the new content at once.
export function showSavedHomeContent({ texts, images }) {
  saved = { texts: texts || {}, images: images || {} }
  loading = Promise.resolve()
  listeners.forEach(listener => listener(saved))
}

export function useHomeContent() {
  const editing = useContext(EditingContext)
  const [content, setContent] = useState(saved)
  useEffect(() => {
    if (editing) return
    listeners.add(setContent)
    loadOnce().then(() => setContent(saved))
    return () => { listeners.delete(setContent) }
  }, [editing])
  const texts = editing ? editing.texts : content.texts
  const images = editing ? editing.images : content.images
  return { editing, text: key => homeText(texts, key), image: slot => images?.[slot] || null }
}

// Inline style that swaps a CSS background picture (`var(--name, url(original))`) for a replacement.
export const pictureStyle = (name, url) => url ? { [`--${name}`]: `url("${url.replace(/["\\]/g, '\\$&')}")` } : undefined

// One piece of homepage text. Headings keep the line breaks an editor typed.
export function HomeText({ k }) {
  const { editing, text } = useHomeContent()
  const field = HOME_TEXT_FIELD[k]
  if (editing) return <EditableText field={field} value={editing.texts[k] ?? ''} editing={editing} />
  const value = text(k)
  return field.kind === 'title' ? value.split('\n').flatMap((line, index) => index ? [<br key={index} />, line] : [line]) : value
}

const readText = node => node.innerText ?? node.textContent ?? ''
function writeText(node, value) {
  if ('innerText' in node) node.innerText = value
  else node.textContent = value
}

// Typed straight into the page, so the editor sees exactly how the homepage will look.
function EditableText({ field, value, editing }) {
  const node = useRef(null)
  // Only rewrite the text when it changed from outside (Use original, Discard, the same piece
  // edited elsewhere on the page); rewriting while typing would move the cursor.
  useLayoutEffect(() => { if (node.current && readText(node.current) !== value) writeText(node.current, value) }, [value])
  const multiline = field.kind === 'title'
  return <span ref={node} className={styles.editable} contentEditable="plaintext-only" suppressContentEditableWarning
    role="textbox" aria-label={`${field.section}: ${field.label}`} aria-multiline={multiline} spellCheck
    data-placeholder={field.original} data-home-text={field.key}
    data-changed={value.trim() !== '' && value.trim() !== field.original}
    onFocus={() => editing.focus(field.key)}
    onInput={event => editing.change(field.key, readText(event.currentTarget))}
    onKeyDown={event => {
      // Only headings have lines; elsewhere Enter (and Escape) finishes the piece.
      if (event.key === 'Escape' || (event.key === 'Enter' && !multiline)) { event.preventDefault(); event.currentTarget.blur() }
    }}
    onPaste={event => {
      if (multiline) return
      event.preventDefault()
      const pasted = event.clipboardData.getData('text/plain').replace(/\s*\n\s*/g, ' ')
      document.execCommand('insertText', false, pasted)
    }} />
}

// "Change picture" and "Use original picture" on top of a replaceable picture (editor page only).
export function PictureControl({ slot }) {
  const { editing, image } = useHomeContent()
  const input = useRef(null)
  if (!editing) return null
  const { label } = HOME_IMAGES[slot]
  return <div className={styles.pictureControl}>
    <button type="button" disabled={editing.busy} onClick={() => input.current.click()}>Change {label.toLowerCase()}</button>
    {image(slot) && <button type="button" disabled={editing.busy} onClick={() => editing.changeImage(slot, null)}>Use original picture</button>}
    <input ref={input} type="file" accept="image/jpeg,image/png" className={styles.hiddenInput} tabIndex={-1} aria-hidden="true"
      onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) editing.changeImage(slot, file) }} />
  </div>
}
