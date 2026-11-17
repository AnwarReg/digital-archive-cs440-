import { useEffect, useState } from 'react'

export function useRotatedImageUrl(sourceUrl, rotation = 0) {
  const [preview, setPreview] = useState({ sourceUrl, rotation: 0, url: sourceUrl })

  useEffect(() => {
    if (!sourceUrl || !rotation) return undefined
    // A canvas gives the crop controls the same upright pixels the server will save.
    const image = new Image()
    let active = true
    let objectUrl
    image.onload = () => {
      const canvas = document.createElement('canvas')
      const sideways = rotation % 180 !== 0
      // Preview pixels need only fit the editor; the server rotates the full upload.
      const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight))
      canvas.width = Math.max(1, Math.round((sideways ? image.naturalHeight : image.naturalWidth) * scale))
      canvas.height = Math.max(1, Math.round((sideways ? image.naturalWidth : image.naturalHeight) * scale))
      const context = canvas.getContext('2d')
      if (!context) return
      context.translate(canvas.width / 2, canvas.height / 2)
      context.rotate(rotation * Math.PI / 180)
      context.drawImage(image, -image.naturalWidth * scale / 2, -image.naturalHeight * scale / 2,
        image.naturalWidth * scale, image.naturalHeight * scale)
      canvas.toBlob(blob => {
        if (!active || !blob) return
        objectUrl = URL.createObjectURL(blob)
        setPreview({ sourceUrl, rotation, url: objectUrl })
      }, 'image/jpeg', 0.85)
    }
    image.src = sourceUrl
    return () => {
      active = false
      image.onload = null
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [sourceUrl, rotation])

  if (!sourceUrl || !rotation) return sourceUrl
  return preview.sourceUrl === sourceUrl && preview.rotation === rotation ? preview.url : null
}
