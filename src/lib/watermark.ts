/**
 * Watermark painting shared by the editor preview (CanvasStage) and the final
 * export renderer (exportDocument): one implementation, so the on-screen
 * preview cannot silently drift from the exported file.
 *
 * Box model (spec §7.2): the watermark lives inside a movable/resizable
 * normalized box on the corrected canvas. Font size is a fraction of canvas
 * width; text wraps inside the box width and the wrapped line block is
 * centered horizontally and vertically inside the box.
 */
import { WATERMARK_COLOR } from '../models/constants'
import type { WatermarkState } from '../models/types'

export function drawWatermark(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  wm: WatermarkState,
): void {
  const text = wm.text.trim()
  if (!text) return

  const fontSize = wm.fontSize * width
  ctx.font = `bold ${fontSize}px sans-serif`
  ctx.fillStyle = WATERMARK_COLOR
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  const boxX = wm.x * width
  const boxY = wm.y * height
  const boxW = wm.w * width
  const boxH = wm.h * height

  // Wrap text if too long for the box.
  const lines = wrapText(ctx, text, boxW)
  const lineHeight = fontSize * 1.2

  // Center the line block inside the box (overflow allowed).
  const centerX = boxX + boxW / 2
  const centerY = boxY + boxH / 2
  const startY = centerY - ((lines.length - 1) * lineHeight) / 2

  const rotation = wm.rotation || 0
  if (rotation !== 0) {
    ctx.save()
    ctx.translate(centerX, centerY)
    ctx.rotate((rotation * Math.PI) / 180)
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], 0, startY - centerY + i * lineHeight)
    }
    ctx.restore()
  } else {
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], centerX, startY + i * lineHeight)
    }
  }
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(' ')
  const lines: string[] = []
  let currentLine = ''

  for (const word of words) {
    const testLine = currentLine ? `${currentLine} ${word}` : word
    const metrics = ctx.measureText(testLine)
    if (metrics.width > maxWidth && currentLine) {
      lines.push(currentLine)
      currentLine = word
    } else {
      currentLine = testLine
    }
  }
  if (currentLine) {
    lines.push(currentLine)
  }

  return lines
}