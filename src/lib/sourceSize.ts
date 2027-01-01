/**
 * Dimension probing for CanvasImageSource, shared by warpPerspective and
 * ocr/rotate (previously two character-identical private copies): live video
 * elements report videoWidth/videoHeight, <img> elements naturalWidth/
 * naturalHeight, and canvas-like sources plain width/height.
 */
export function sourceWidth(source: CanvasImageSource): number {
  if ('videoWidth' in source && source.videoWidth) return source.videoWidth
  if ('naturalWidth' in source && source.naturalWidth) return source.naturalWidth
  return (source as { width: number }).width
}

export function sourceHeight(source: CanvasImageSource): number {
  if ('videoHeight' in source && source.videoHeight) return source.videoHeight
  if ('naturalHeight' in source && source.naturalHeight) return source.naturalHeight
  return (source as { height: number }).height
}