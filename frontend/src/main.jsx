import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './ui-polish.css'
import PublicSite from './PublicSite.jsx'
import { editorAreaUrl } from './services/site'

// Forward old editor links before the public site loads, and if one is opened later.
function forwardEditorLink() {
  const target = editorAreaUrl(window.location.hash)
  if (target) window.location.replace(target)
  return Boolean(target)
}
window.addEventListener('hashchange', forwardEditorLink)

if (!forwardEditorLink()) createRoot(document.getElementById('root')).render(
  <StrictMode>
    <PublicSite />
  </StrictMode>,
)
