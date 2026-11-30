// The homepage text editors can change, with the site's original wording. The homepage shows an
// editor's saved text for a piece when there is one, otherwise the original, so it never goes blank.
// `kind`: 'line' (one short line), 'title' (a heading; each new line starts a new line), 'text',
// 'mark' (the few letters in the circle beside the site name).
const path = (n, label, title, text, action) => [
  { key: `path${n}_label`, label: `Card ${n}: small label`, kind: 'line', original: label },
  { key: `path${n}_title`, label: `Card ${n}: heading`, kind: 'title', original: title },
  { key: `path${n}_text`, label: `Card ${n}: description`, kind: 'text', original: text },
  { key: `path${n}_action`, label: `Card ${n}: link text`, kind: 'line', original: action },
]

export const HOME_TEXT_SECTIONS = [
  { title: 'Top and bottom of every page', fields: [
    { key: 'site_tagline', label: 'Line in the red band at the top', kind: 'line', original: 'Records of the past, read with care' },
    { key: 'site_mark', label: 'Letters in the circle', kind: 'mark', original: 'DA' },
    { key: 'site_title', label: 'Site name', kind: 'line', original: 'Trans-Atlantic Slave Trade' },
    { key: 'site_subtitle', label: 'Line under the site name', kind: 'line', original: 'A Digital Archive' },
    { key: 'footer_credit', label: 'Credit line at the bottom', kind: 'line', original: 'CS 440 · Professor Traut & project team' },
  ] },
  { title: 'Opening', fields: [
    { key: 'hero_eyebrow', label: 'Small heading', kind: 'line', original: 'FOLLOW A THREAD THROUGH THE ARCHIVE' },
    { key: 'hero_title', label: 'Main heading', kind: 'title', original: 'History lives in the places\nwe remember.' },
    { key: 'hero_text', label: 'Introduction', kind: 'text', original: 'Explore writings and places connected to the trans-Atlantic slave trade. Follow the original records, discover their context, and make connections across the archive.' },
    { key: 'hero_footnote', label: 'Line under the buttons', kind: 'line', original: 'WRITINGS · PLACES · HISTORICAL CONNECTIONS' },
  ] },
  { title: 'Welcome', fields: [
    { key: 'welcome_eyebrow', label: 'Small heading', kind: 'line', original: 'WELCOME TO THE DIGITAL ARCHIVE' },
    { key: 'welcome_title', label: 'Heading', kind: 'title', original: 'Original records.\nNew connections.' },
    { key: 'welcome_text', label: 'Text', kind: 'text', original: 'This collection brings together archival writings and the places connected to the trans-Atlantic slave trade. Read original scanned pages, explore available transcriptions, and follow the geographical connections within the records.' },
  ] },
  { title: 'Explore the archive', fields: [
    { key: 'explore_eyebrow', label: 'Small heading', kind: 'line', original: 'FIND YOUR STARTING POINT' },
    { key: 'explore_title', label: 'Heading', kind: 'title', original: 'Explore the archive' },
    ...path(1, '01 / WRITINGS', 'Read the records', 'Browse archival writings, scanned pages, and available transcriptions.', 'Browse the collection'),
    ...path(2, '02 / PLACES', 'Discover the places', 'Explore photographs and the writings connected to each location.', 'Discover places'),
    ...path(3, '03 / GEOGRAPHY', 'Follow the connections', 'Navigate the map to see where the archive’s records lead.', 'Open the map'),
  ] },
  { title: 'Featured writings', fields: [
    { key: 'featured_eyebrow', label: 'Small heading', kind: 'line', original: 'A CLOSER LOOK' },
    { key: 'featured_title', label: 'Heading', kind: 'title', original: 'Featured writings' },
  ] },
  { title: 'Places', fields: [
    { key: 'places_eyebrow', label: 'Small heading', kind: 'line', original: 'A CONNECTED HISTORY' },
    { key: 'places_title', label: 'Heading', kind: 'title', original: 'Explore the places in the archive.' },
    { key: 'places_text', label: 'Text', kind: 'text', original: 'Follow the gold markers to real places in the collection. Select a place to discover its photographs and connected writings.' },
  ] },
]

export const HOME_TEXT_FIELDS = HOME_TEXT_SECTIONS.flatMap(section => section.fields.map(field => ({ ...field, section: section.title })))
export const HOME_TEXT_FIELD = Object.fromEntries(HOME_TEXT_FIELDS.map(field => [field.key, field]))
const ORIGINAL = Object.fromEntries(HOME_TEXT_FIELDS.map(field => [field.key, field.original]))
// Must match the server's limits (backend/app/services/home_text.py).
export const HOME_TEXT_LIMITS = { mark: 4, line: 80, title: 140, text: 800 }

// Homepage pictures editors can replace; without a replacement the site's own picture shows.
export const HOME_IMAGES = {
  hero: { label: 'Opening picture', original: '/hero-coast.jpg' },
  footer: { label: 'Footer picture', original: '/footer-coast.jpg' },
}
// Same rules as the server: JPEG or PNG, up to 20 MiB.
export const HOME_IMAGE_TYPES = ['image/jpeg', 'image/png']
export const HOME_IMAGE_MAX_BYTES = 20 * 1024 * 1024

// The text to show for a piece: the editor's saved text, or the original.
export const homeText = (saved, key) => (saved?.[key] || '').trim() || ORIGINAL[key]

// What to save: only the pieces that differ from the original wording.
export function changedHomeText(values) {
  return Object.fromEntries(Object.entries(values)
    .map(([key, value]) => [key, (value || '').trim()])
    .filter(([key, value]) => value && value !== ORIGINAL[key]))
}
