import { useEffect } from 'react'

// Every screen with unsaved work registers here, so the editor area can also ask before
// switching screens in-app (a hash change), which the browser's own prompt never sees.
const unsaved = new Set()
let skipNextCheck = false

// While `active`, the browser asks for confirmation before the page is closed, reloaded,
// or left for another page (such as the public archive from the editor area).
export function useLeaveWarning(active) {
  useEffect(() => {
    if (!active) return
    const token = {}
    unsaved.add(token)
    const warn = event => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => { unsaved.delete(token); window.removeEventListener('beforeunload', warn) }
  }, [active])
}

// In-app navigation asks this first; true means it may go ahead.
export function confirmLeave() {
  if (skipNextCheck) { skipNextCheck = false; return true }
  return unsaved.size === 0 || window.confirm('You have unsaved changes or uploads in progress. Leave this screen and lose them?')
}

// For moving on after a successful save or delete, when nothing would be lost.
export function navigateWithoutWarning(hash) {
  if (window.location.hash === hash) return
  skipNextCheck = true
  window.location.hash = hash
}
