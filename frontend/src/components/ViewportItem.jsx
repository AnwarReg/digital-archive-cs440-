import { useEffect, useRef, useState } from 'react'

const listeners = new Map()
let sharedObserver

function observe(element, onVisibility) {
  // One observer handles a long document instead of creating one browser observer per page.
  if (!sharedObserver) sharedObserver = new window.IntersectionObserver(entries => {
    for (const entry of entries) listeners.get(entry.target)?.(entry.isIntersecting)
  }, { rootMargin: '500px' })
  listeners.set(element, onVisibility)
  sharedObserver.observe(element)
  return () => {
    sharedObserver.unobserve(element)
    listeners.delete(element)
    if (listeners.size === 0) { sharedObserver.disconnect(); sharedObserver = null }
  }
}

// Keep the list's space while expensive controls and images are outside the viewport.
export default function ViewportItem({ children, enabled, estimateHeight, id, pinned = false }) {
  const elementRef = useRef(null)
  const [nearby, setNearby] = useState(false)
  const [height, setHeight] = useState(estimateHeight)
  const canObserve = enabled && typeof window !== 'undefined' && 'IntersectionObserver' in window

  useEffect(() => {
    if (!canObserve) return undefined
    const element = elementRef.current
    // Observe a margin around the viewport so a row is ready before it scrolls into view.
    return observe(element, isIntersecting => {
      if (isIntersecting) {
        setNearby(true)
      } else if (!pinned && !element.contains(document.activeElement)) {
        setHeight(element.getBoundingClientRect().height || estimateHeight)
        setNearby(false)
      }
    })
  }, [canObserve, estimateHeight, pinned])

  const showContent = !canObserve || nearby || pinned
  return <li id={id} ref={elementRef} data-viewport-placeholder={showContent ? undefined : ''}
    style={showContent ? undefined : { height, boxSizing: 'border-box' }}>
    {showContent ? children() : null}
  </li>
}
