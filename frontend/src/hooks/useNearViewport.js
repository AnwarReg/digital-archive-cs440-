import { useEffect, useRef, useState } from 'react'

// Once revealed, previews stay mounted; scrolling back never downloads them again.
export function useNearViewport(defer = true) {
  const ref = useRef(null)
  const [revealed, reveal] = useState(false)
  const visible = !defer || revealed || typeof IntersectionObserver === 'undefined'
  useEffect(() => {
    if (visible || !ref.current) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect()
        reveal(true)
      }
    }, { rootMargin: '240px' })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [visible])
  return [ref, visible, () => reveal(true)]
}
