import { useEffect } from 'react'

// While `active`, the browser asks for confirmation before the page is closed, reloaded,
// or left for another page (such as the public archive from the editor area).
export function useLeaveWarning(active) {
  useEffect(() => {
    if (!active) return
    const warn = event => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [active])
}
