const clamp = (value, low, high) => Math.max(low, Math.min(high, value))

// Keep the box inside the image and at least two percentage points wide and high.
export function moveCropBox(previous, handle, dx, dy) {
  if (handle === 'move') {
    const x = clamp(dx, -previous.left, 100 - previous.right)
    const y = clamp(dy, -previous.top, 100 - previous.bottom)
    return { left: previous.left + x, right: previous.right + x, top: previous.top + y, bottom: previous.bottom + y }
  }
  return {
    left: handle.includes('left') ? clamp(previous.left + dx, 0, previous.right - 2) : previous.left,
    right: handle.includes('right') ? clamp(previous.right + dx, previous.left + 2, 100) : previous.right,
    top: handle.includes('top') ? clamp(previous.top + dy, 0, previous.bottom - 2) : previous.top,
    bottom: handle.includes('bottom') ? clamp(previous.bottom + dy, previous.top + 2, 100) : previous.bottom,
  }
}
