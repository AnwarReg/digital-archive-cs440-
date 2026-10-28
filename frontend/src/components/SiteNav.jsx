import { useCallback, useLayoutEffect, useRef } from 'react'
import styles from '../App.module.css'

const href = view => `#${new URLSearchParams({ view })}`

// One rule that travels between tabs, rather than a separate rule per tab.
// Shared by the public reader and the editor area, which list different tabs.
export default function SiteNav({ items, view, label = 'Main navigation' }) {
  const ref = useRef(null)
  // The rule follows the pointer, and returns to the current tab when it leaves.
  const place = useCallback(target => {
    const nav = ref.current
    if (!nav) return
    const item = target || nav.querySelector('[aria-current]')
    if (!item) return nav.style.setProperty('--ind-opacity', '0')
    const { paddingLeft, paddingRight } = getComputedStyle(item)
    nav.style.setProperty('--ind-left', `${item.offsetLeft + parseFloat(paddingLeft)}px`)
    nav.style.setProperty('--ind-width', `${item.offsetWidth - parseFloat(paddingLeft) - parseFloat(paddingRight)}px`)
    nav.style.setProperty('--ind-opacity', '1')
  }, [])
  useLayoutEffect(() => {
    const reset = () => place()
    reset()
    // Webfonts land after first paint and change label widths.
    document.fonts?.ready.then(reset).catch(() => {})
    window.addEventListener('resize', reset)
    return () => window.removeEventListener('resize', reset)
  }, [view, place])
  return <nav ref={ref} className={styles.nav} aria-label={label} onMouseLeave={() => place()}>
    {/* An explicit path lets the reader link to the separate editor page. */}
    {items.map(([key, text, path]) => <a key={key} href={path || href(key)}
      onMouseEnter={event => place(event.currentTarget)}
      onFocus={event => place(event.currentTarget)}
      onBlur={() => place()}
      aria-current={key === view ? 'page' : undefined}>{text}</a>)}
    <span className={styles.navIndicator} aria-hidden="true" />
  </nav>
}
