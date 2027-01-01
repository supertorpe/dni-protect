import {
  DNI_ASPECT_RATIO,
  PREVIEW_ASPECT_TOLERANCE,
  PREVIEW_EDGE_MARGIN_FRACTION,
  PREVIEW_MAX_CORNER_DEVIATION_DEG,
  PREVIEW_MAX_OPPOSITE_SIDE_RATIO,
  PREVIEW_MIN_COVERAGE,
} from '../../models/constants'
import { quadArea } from '../../lib/geometry'
import type { CornerPoints, Point, Quad } from '../../models/types'

/** Axis-aligned rectangle in CSS pixels, used for the capture guide. */
export interface GuideRect {
  x: number
  y: number
  w: number
  h: number
}

/**
 * Largest rectangle with the DNI card aspect ratio (1.586) that fits
 * inside a `width` x `height` box, inset by 6% and centred. Preview
 * detection scans only this rect, so the user must fit the card inside it.
 */
export function computeGuideRect(width: number, height: number): GuideRect {
  const insetW = width * 0.88
  const insetH = height * 0.88
  let w = insetW
  let h = w / DNI_ASPECT_RATIO
  if (h > insetH) {
    h = insetH
    w = h * DNI_ASPECT_RATIO
  }
  return { x: (width - w) / 2, y: (height - h) / 2, w, h }
}

/**
 * Integer, in-frame version of a guide rect: canvas sub-rects and drawImage
 * source rects need whole pixels, and a guide from a stale/resized frame
 * must never crop outside the video.
 */
export function clampGuideRect(guide: GuideRect, width: number, height: number): GuideRect {
  const x = Math.min(Math.max(0, Math.floor(guide.x)), Math.max(0, width - 1))
  const y = Math.min(Math.max(0, Math.floor(guide.y)), Math.max(0, height - 1))
  const w = Math.min(Math.max(1, Math.round(guide.w)), Math.max(1, width - x))
  const h = Math.min(Math.max(1, Math.round(guide.h)), Math.max(1, height - y))
  return { x, y, w, h }
}

/** Shift a quad by (dx, dy) — crop-relative corners back to full-frame coords. */
export function offsetQuad(quad: Quad, dx: number, dy: number): Quad {
  return quad.map((p) => ({ x: p.x + dx, y: p.y + dy })) as Quad
}

/**
 * Draw the guide sub-rect of `video` onto `canvas` at the guide's own size,
 * so scanic only ever sees the proposed frame. Returns the canvas, or null
 * when no 2d context is available (caller degrades to manual capture).
 */
export function drawGuideCrop(
  video: HTMLVideoElement,
  guide: GuideRect,
  canvas: HTMLCanvasElement,
): HTMLCanvasElement | null {
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  canvas.width = guide.w
  canvas.height = guide.h
  ctx.drawImage(video, guide.x, guide.y, guide.w, guide.h, 0, 0, guide.w, guide.h)
  return canvas
}

/**
 * The rect the video actually occupies inside a container rendering it
 * with `object-contain`: same scale/centering as mapQuadToDisplay.
 */
export function computeDisplayRect(
  videoWidth: number,
  videoHeight: number,
  containerWidth: number,
  containerHeight: number,
): GuideRect {
  const scale = Math.min(containerWidth / videoWidth, containerHeight / videoHeight)
  const w = videoWidth * scale
  const h = videoHeight * scale
  return { x: (containerWidth - w) / 2, y: (containerHeight - h) / 2, w, h }
}

export interface PreviewAssessment {
  ready: boolean
  /** Long side / short side of the quad (orientation-independent). */
  aspectRatio: number
  /** Quad area as a fraction of the frame area. */
  coverage: number
  /** Largest deviation from 90 degrees across the four corners. */
  maxCornerDeviationDeg: number
  /** Largest opposite-side length ratio (1 = perfectly rectangular). */
  oppositeSideRatio: number
}

function edgeLength(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

function interiorAngleDeg(prev: Point, vertex: Point, next: Point): number {
  const v1 = { x: prev.x - vertex.x, y: prev.y - vertex.y }
  const v2 = { x: next.x - vertex.x, y: next.y - vertex.y }
  const denom = Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y)
  if (denom === 0) return 0
  const cos = Math.min(1, Math.max(-1, (v1.x * v2.x + v1.y * v2.y) / denom))
  return (Math.acos(cos) * 180) / Math.PI
}

/** Cross products of successive edges must share a sign for a convex quad. */
function isConvex(quad: Quad): boolean {
  let sign = 0
  for (let i = 0; i < 4; i++) {
    const a = quad[i]
    const b = quad[(i + 1) % 4]
    const c = quad[(i + 2) % 4]
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    if (cross === 0) return false
    const s = Math.sign(cross)
    if (sign === 0) sign = s
    else if (s !== sign) return false
  }
  return true
}

/**
 * Gate a detected quad for auto-capture: finite, convex, fully inside the
 * frame with a small margin, large enough, DNI aspect (1.586, either
 * orientation), near-right angles and consistent opposite sides — i.e. a
 * good distance and near-orthogonal projection. The quad only decides
 * WHEN to shoot (and is a fallback seed); the captured still is ML-
 * detected, so this only needs "good enough to shoot".
 */
export function evaluatePreviewQuad(quad: Quad, width: number, height: number): PreviewAssessment {
  const notReady: PreviewAssessment = {
    ready: false,
    aspectRatio: 0,
    coverage: 0,
    maxCornerDeviationDeg: 0,
    oppositeSideRatio: 1,
  }
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return notReady
  if (!quad.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) return notReady
  if (!isConvex(quad)) return notReady

  const marginX = width * PREVIEW_EDGE_MARGIN_FRACTION
  const marginY = height * PREVIEW_EDGE_MARGIN_FRACTION
  const inside = quad.every((p) => p.x >= marginX && p.x <= width - marginX && p.y >= marginY && p.y <= height - marginY)
  if (!inside) return notReady

  const sides = [
    edgeLength(quad[0], quad[1]),
    edgeLength(quad[1], quad[2]),
    edgeLength(quad[2], quad[3]),
    edgeLength(quad[3], quad[0]),
  ]
  if (sides.some((s) => s <= 0)) return notReady
  const horizontal = (sides[0] + sides[2]) / 2
  const vertical = (sides[1] + sides[3]) / 2
  const aspectRatio = Math.max(horizontal, vertical) / Math.min(horizontal, vertical)
  const coverage = quadArea(quad) / (width * height)
  let maxCornerDeviationDeg = 0
  for (let i = 0; i < 4; i++) {
    const angle = interiorAngleDeg(quad[(i + 3) % 4], quad[i], quad[(i + 1) % 4])
    maxCornerDeviationDeg = Math.max(maxCornerDeviationDeg, Math.abs(angle - 90))
  }
  const oppositeSideRatio = Math.max(
    Math.max(sides[0], sides[2]) / Math.min(sides[0], sides[2]),
    Math.max(sides[1], sides[3]) / Math.min(sides[1], sides[3]),
  )

  const ready =
    Math.abs(aspectRatio - DNI_ASPECT_RATIO) / DNI_ASPECT_RATIO <= PREVIEW_ASPECT_TOLERANCE &&
    coverage >= PREVIEW_MIN_COVERAGE &&
    maxCornerDeviationDeg <= PREVIEW_MAX_CORNER_DEVIATION_DEG &&
    oppositeSideRatio <= PREVIEW_MAX_OPPOSITE_SIDE_RATIO

  return { ready, aspectRatio, coverage, maxCornerDeviationDeg, oppositeSideRatio }
}

/**
 * Consecutive-frame stability gate: returns true once `requiredFrames`
 * ready observations arrive in a row. Any non-ready observation resets
 * the count, so a moving or tilting card never fires mid-gesture.
 */
export function createStabilityTracker(requiredFrames: number) {
  let consecutive = 0
  return {
    observe(ready: boolean): boolean {
      consecutive = ready ? consecutive + 1 : 0
      return consecutive >= requiredFrames
    },
    reset(): void {
      consecutive = 0
    },
  }
}

/** Order scanic's named corners into the domain Quad (TL, TR, BR, BL). */
export function cornersToQuad(corners: {
  topLeft: Point
  topRight: Point
  bottomRight: Point
  bottomLeft: Point
}): Quad {
  return [corners.topLeft, corners.topRight, corners.bottomRight, corners.bottomLeft]
}

/** Order a Quad (TL, TR, BR, BL) back into named corners. */
export function quadToCornerPoints(quad: Quad): CornerPoints {
  return {
    topLeft: quad[0],
    topRight: quad[1],
    bottomRight: quad[2],
    bottomLeft: quad[3],
  }
}

/**
 * Map a quad from video-pixel coordinates to display CSS pixels for a
 * container of `containerWidth` x `containerHeight` rendering the video
 * with `object-contain` (letterboxed, centred).
 */
export function mapQuadToDisplay(
  quad: Quad,
  videoWidth: number,
  videoHeight: number,
  containerWidth: number,
  containerHeight: number,
): Quad {
  if (videoWidth <= 0 || videoHeight <= 0) return quad
  const rect = computeDisplayRect(videoWidth, videoHeight, containerWidth, containerHeight)
  const scale = rect.w / videoWidth
  return quad.map((p) => ({ x: rect.x + p.x * scale, y: rect.y + p.y * scale })) as Quad
}
