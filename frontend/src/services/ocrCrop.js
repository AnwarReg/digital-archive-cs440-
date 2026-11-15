// Analyze a small browser preview. The saved crop uses fractions, so it also
// applies to the full-resolution image read by the worker.
export function suggestPaperCrop(pixels, width, height) {
  if (!pixels || width < 8 || height < 8) return null
  const rows = new Uint32Array(height)
  const columns = new Uint32Array(width)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4
      const brightness = (pixels[index] + pixels[index + 1] + pixels[index + 2]) / 3
      if (brightness >= 150) { rows[y]++; columns[x]++ }
    }
  }
  const activeRows = [...rows.keys()].filter(y => rows[y] >= width * 0.25)
  const activeColumns = [...columns.keys()].filter(x => columns[x] >= height * 0.25)
  if (!activeRows.length || !activeColumns.length) return null

  const marginX = Math.max(2, Math.round(width * 0.02))
  const marginY = Math.max(2, Math.round(height * 0.02))
  const left = Math.max(0, activeColumns[0] - marginX) / width
  const top = Math.max(0, activeRows[0] - marginY) / height
  const right = Math.min(width, activeColumns.at(-1) + marginX + 1) / width
  const bottom = Math.min(height, activeRows.at(-1) + marginY + 1) / height
  if (left < 0.01 && top < 0.01 && right > 0.99 && bottom > 0.99) return null
  return [left, top, right, bottom]
}

export function suggestCropFromImage(image) {
  const scale = Math.min(1, 512 / Math.max(image.naturalWidth, image.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  try {
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return suggestPaperCrop(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)
  } catch { return null }
}
