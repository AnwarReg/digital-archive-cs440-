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
      // Preview pixels need only fit the editor; the server rotates the full upload.
      const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight))
      const angle = rotation * Math.PI / 180
      const width = image.naturalWidth * scale
      const height = image.naturalHeight * scale
      canvas.width = Math.max(1, Math.ceil(Math.abs(width * Math.cos(angle)) + Math.abs(height * Math.sin(angle))))
      canvas.height = Math.max(1, Math.ceil(Math.abs(width * Math.sin(angle)) + Math.abs(height * Math.cos(angle))))
      const context = canvas.getContext('2d')
      if (!context) return
      context.fillStyle = '#fff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.translate(canvas.width / 2, canvas.height / 2)
      context.rotate(angle)
      context.drawImage(image, -width / 2, -height / 2, width, height)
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
