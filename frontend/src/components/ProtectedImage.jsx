import { useEffect, useState } from 'react'
import { request } from '../services/api'

export default function ProtectedImage({ src, onError, ...props }) {
  const [image, setImage] = useState(null)
  // API images need bearer headers; external signed S3 URLs must never receive them.
  useEffect(() => {
    if (!src?.startsWith('/api/')) return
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
  }, [src, onError])
  const url = src?.startsWith('/api/') ? (image?.src === src ? image.url : null) : src
  return url ? <img {...props} src={url} onError={onError} /> : null
}
