import { useNearViewport } from '../hooks/useNearViewport'
import { useEffect, useState } from 'react'
import { request } from '../services/api'

export default function ProtectedImage({ src, onError, loading, onLoad, ...props }) {
  const [frame, visible] = useNearViewport(loading === 'lazy')
  const [image, setImage] = useState(null)
  // API images need bearer headers; external signed S3 URLs must never receive them.
  useEffect(() => {
    if (!visible || !src?.startsWith('/api/')) return
    const controller = new AbortController()
    let objectUrl
    request(src.slice(4), { signal: controller.signal, blob: true })
      .then(blob => {
        if (controller.signal.aborted) return
        objectUrl = URL.createObjectURL(blob)
        setImage({ src, url: objectUrl })
      })
      .catch(error => { if (!controller.signal.aborted) onError?.(error) })
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [src, onError, visible])
  const url = src?.startsWith('/api/') ? (image?.src === src ? image.url : null) : src
  // The placeholder uses the same sizing styles, but never fires consumer load events.
  if (!visible || !url) return <img {...props} ref={frame} src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=" />
  return url ? <img {...props} decoding="async" src={url} onError={onError} onLoad={onLoad} /> : null
}
