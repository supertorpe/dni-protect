import type { Quad, Point } from '../../models/types'
import { sourceWidth, sourceHeight } from '../../lib/sourceSize'

/**
 * Rotate a source image 90° clockwise onto a new canvas.
 * Returns the canvas and its dimensions (swapped: W×H → H×W).
 *
 * Uses OffscreenCanvas so it works in worker scope (no `document`).
 */
export function rotate90Cw(source: CanvasImageSource): {
  canvas: OffscreenCanvas
  width: number
  height: number
} {
  const srcW = sourceWidth(source)
  const srcH = sourceHeight(source)
  // Rotated image is H×W.
  const width = srcH
  const height = srcW

  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D context not supported')

  // 90° CW: translate to (H, 0), then rotate +90°.
  ctx.translate(width, 0)
  ctx.rotate(Math.PI / 2)
  ctx.drawImage(source, 0, 0)

  return { canvas, width, height }
}

/**
 * Map a quad from CW-rotated image space back to original image space.
 * Inverse of mapQuadForwardToCw.
 *
 * Forward: original (x, y) → rotated (H-1-y, x).
 * Backward: rotated (x', y') → original (y', H-1-x').
 */
export function mapQuadBackFromCw(quad: Quad, srcWidth: number, srcHeight: number): Quad {
  return quad.map((p) => rotateBack(p, srcWidth, srcHeight)) as Quad
}

/**
 * Map a quad from original image space to CW-rotated image space.
 * Inverse of mapQuadBackFromCw.
 */
export function mapQuadForwardToCw(quad: Quad, srcWidth: number, srcHeight: number): Quad {
  return quad.map((p) => rotateForward(p, srcWidth, srcHeight)) as Quad
}

function rotateForward(p: Point, _srcWidth: number, srcHeight: number): Point {
  // (x, y) → (H-1-y, x)
  return { x: srcHeight - 1 - p.y, y: p.x }
}

function rotateBack(p: Point, _srcWidth: number, srcHeight: number): Point {
  // (x', y') → (y', H-1-x')
  return { x: p.y, y: srcHeight - 1 - p.x }
}