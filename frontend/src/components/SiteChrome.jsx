import { HomeText, PictureControl, pictureStyle, useHomeContent } from './HomeContent'
import styles from '../App.module.css'

export const NAV_ITEMS = [['home', 'Home'], ['browse', 'Browse archives'], ['locations', 'Places'], ['map', 'Map'], ['editor', 'Editor area', '/admin/']]
const viewHref = view => `#${new URLSearchParams({ view })}`

// The site name at the top of every public page; editors can change its words and letters.
export function SiteHeader() {
  const { editing } = useHomeContent()
  return <header className={styles.header}>
    <a className={styles.brand} href={viewHref('home')}>
      <span className={styles.brandMark} aria-hidden={editing ? undefined : 'true'}><HomeText k="site_mark" /></span>
      <span><HomeText k="site_title" /><small><HomeText k="site_subtitle" /></small></span>
    </a>
  </header>
}

// The pictured footer of every public page.
export function SiteFooter() {
  const { image } = useHomeContent()
  return <footer className={styles.footer} style={pictureStyle('footer-image', image('footer'))}>
    <PictureControl slot="footer" />
    <div className={styles.footerIdentity}><strong><HomeText k="site_title" /></strong><p><HomeText k="site_subtitle" /></p><p><HomeText k="footer_credit" /></p></div>
    <nav className={styles.footerLinks} aria-label="Footer navigation">{NAV_ITEMS.filter(([key]) => key !== 'editor').map(([key, label, path]) => <a key={key} href={path || viewHref(key)}>{label}</a>)}</nav>
  </footer>
}
