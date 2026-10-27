import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { filterComboboxOptions, resolveComboboxOption } from '../services/comboboxOptions'
import styles from './FilterCombobox.module.css'

export default function FilterCombobox({ label, name, value = '', options, onChange, placeholder, disabled, hint }) {
  const id = useId()
  const root = useRef(null)
  const input = useRef(null)
  const popup = useRef(null)
  const [draft, setDraft] = useState(null)
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [position, setPosition] = useState(null)
  const [touched, setTouched] = useState(false)
  const selected = options.find(option => option.value === String(value))
  const text = draft?.value === value ? draft.text : value ? selected?.label || String(value) : ''
  const invalid = !disabled && Boolean(text.trim()) && !resolveComboboxOption(options, text)
  const choices = filterComboboxOptions(options, search)
  const expanded = open && !disabled
  const listId = `${id}-options`
  const errorId = `${id}-error`
  const hintId = `${id}-hint`

  function positionMenu() {
    if (!input.current) return
    const bounds = input.current.getBoundingClientRect()
    const below = window.innerHeight - bounds.bottom
    const above = bounds.top
    const upwards = below < 170 && above > below
    setPosition({
      left: bounds.left, width: bounds.width,
      maxHeight: Math.max(80, Math.min(260, (upwards ? above : below) - 12)),
      ...(upwards ? { bottom: window.innerHeight - bounds.top + 5 } : { top: bounds.bottom + 5 }),
    })
  }
  function openMenu(last = false) {
    if (disabled) return
    positionMenu()
    setSearch('')
    setActive(last ? options.length - 1 : Math.max(0, options.findIndex(option => option.value === String(value))))
    setOpen(true)
  }
  function choose(option) {
    setDraft(null)
    onChange(option.value)
    setSearch('')
    setTouched(false)
    input.current.focus()
    setOpen(false)
  }
  useEffect(() => {
    input.current.setCustomValidity(invalid ? `Choose an available ${label.toLowerCase()} from the list, or clear this field.` : '')
  }, [invalid, label])
  useEffect(() => {
    if (!expanded) return
    function outside(event) {
      if (!root.current.contains(event.target) && !popup.current?.contains(event.target)) {
        setOpen(false)
        setTouched(true)
      }
    }
    function reposition(event) {
      if (!(event.target instanceof Node) || !popup.current?.contains(event.target)) positionMenu()
    }
    document.addEventListener('pointerdown', outside)
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
    }
  }, [expanded])
  useEffect(() => {
    if (expanded) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' })
  }, [expanded, active, listId])

  return <div ref={root} className={styles.field}>
    <label htmlFor={id}>{label}</label>
    <div className={styles.control}>
      <input ref={input} id={id} name={name} className={styles.input} type="text" role="combobox" autoComplete="off"
        value={text} placeholder={placeholder} disabled={disabled} aria-autocomplete="list" aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined} aria-activedescendant={expanded && choices[active] ? `${listId}-${active}` : undefined}
        aria-invalid={touched && invalid} aria-describedby={touched && invalid ? errorId : hint ? hintId : undefined}
        onFocus={() => openMenu()} onBlur={() => { setOpen(false); setTouched(true) }} onInvalid={() => setTouched(true)}
        onChange={event => {
          const next = event.target.value
          const match = resolveComboboxOption(options, next)
          const nextValue = match?.value || ''
          setDraft({ value: nextValue, text: next })
          onChange(nextValue)
          setSearch(next)
          setActive(0)
          setTouched(false)
          positionMenu()
          setOpen(true)
        }}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            if (!expanded) openMenu(event.key === 'ArrowUp')
            else setActive(index => Math.max(0, Math.min(choices.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1))))
          } else if (event.key === 'Enter' && expanded) {
            event.preventDefault()
            if (choices[active]) choose(choices[active])
          } else if (event.key === 'Escape') { setOpen(false) }
          else if (event.key === 'Tab') { setOpen(false); setTouched(true) }
        }} />
      {text && !disabled && <button type="button" className={styles.clear} tabIndex={-1} aria-label={`Clear ${label.toLowerCase()} filter`}
        onMouseDown={event => event.preventDefault()} onClick={() => choose({ value: '', label: '' })}>×</button>}
      <button type="button" className={styles.toggle} tabIndex={-1} disabled={disabled} aria-label={`${expanded ? 'Hide' : 'Show'} available ${label.toLowerCase()} options`}
        onMouseDown={event => event.preventDefault()} onClick={() => { if (expanded) setOpen(false); else { input.current.focus(); openMenu() } }}><span aria-hidden="true">⌄</span></button>
    </div>
    {hint && <span id={hintId} className={styles.hint}>{hint}</span>}
    {touched && invalid && <p id={errorId} role="alert" className={styles.error}>Choose an available option from the list.</p>}
    {expanded && position && createPortal(<div ref={popup} id={listId} role="listbox" aria-label={`${label} options`} className={styles.popup} style={position}>
      {choices.length ? choices.map((option, index) => <button type="button" role="option" tabIndex={-1} id={`${listId}-${index}`} key={option.value}
        aria-selected={option.value === String(value)} data-active={active === index} className={styles.option}
        onMouseDown={event => event.preventDefault()} onMouseMove={() => setActive(index)} onClick={() => choose(option)}>
        <span>{option.label}</span>{option.value === String(value) && <span aria-hidden="true">✓</span>}
      </button>) : <p className={styles.noMatches} role="status">No matching options. Try another name.</p>}
    </div>, document.body)}
  </div>
}
