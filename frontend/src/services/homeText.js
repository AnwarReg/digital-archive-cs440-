// The homepage text editors can change, with the site's original wording. The homepage shows an
// editor's saved text for a piece when there is one, otherwise the original, so it never goes blank.
// `kind`: 'line' (one short line), 'title' (a heading; each new line starts a new line), 'text'.
const path = (n, label, title, text, action) => [
  { key: `path${n}_label`, label: `Card ${n}: small label`, kind: 'line', original: label },
  { key: `path${n}_title`, label: `Card ${n}: heading`, kind: 'title', original: title },
  { key: `path${n}_text`, label: `Card ${n}: description`, kind: 'text', original: text },
  { key: `path${n}_action`, label: `Card ${n}: link text`, kind: 'line', original: action },
]

export const HOME_TEXT_SECTIONS = [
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

export const HOME_TEXT_FIELDS = HOME_TEXT_SECTIONS.flatMap(section => section.fields)
const ORIGINAL = Object.fromEntries(HOME_TEXT_FIELDS.map(field => [field.key, field.original]))
// Must match the server's limits (backend/app/services/home_text.py).
export const HOME_TEXT_LIMITS = { line: 80, title: 140, text: 800 }

// The text to show for a piece: the editor's saved text, or the original.
export const homeText = (saved, key) => (saved?.[key] || '').trim() || ORIGINAL[key]

// What to save: only the pieces that differ from the original wording.
export function changedHomeText(values) {
  return Object.fromEntries(Object.entries(values)
    .map(([key, value]) => [key, (value || '').trim()])
    .filter(([key, value]) => value && value !== ORIGINAL[key]))
}
