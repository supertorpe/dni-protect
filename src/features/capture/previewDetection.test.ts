import { describe, expect, it } from 'vitest'
import {
  clampGuideRect,
  computeGuideRect,
  computeDisplayRect,
  cornersToQuad,
  createStabilityTracker,
  drawGuideCrop,
  evaluatePreviewQuad,
  mapQuadToDisplay,
  offsetQuad,
  quadToCornerPoints,
} from './previewDetection'
import { vi } from 'vitest'
import type { Quad } from '../../models/types'

// 640x480 frame, DNI (1.586:1) centred: 480x302.5 px, landscape.
const GOOD: Quad = [
  { x: 80, y: 88.75 },
  { x: 560, y: 88.75 },
  { x: 560, y: 391.25 },
  { x: 80, y: 391.25 },
]

describe('computeGuideRect', () => {
  it('returns a DNI-ratio (1.586) rectangle centred in a wide container', () => {
    const rect = computeGuideRect(800, 400)
    expect(rect.w / rect.h).toBeCloseTo(1.586, 5)
    expect(rect.w).toBeLessThanOrEqual(800)
    expect(rect.h).toBeLessThanOrEqual(400)
    expect(rect.x + rect.w / 2).toBeCloseTo(400)
    expect(rect.y + rect.h / 2).toBeCloseTo(200)
    expect(rect.x).toBeGreaterThanOrEqual(0)
    expect(rect.y).toBeGreaterThanOrEqual(0)
  })

  it('fits a tall container by height', () => {
    const rect = computeGuideRect(400, 800)
    expect(rect.h).toBeLessThanOrEqual(800)
    expect(rect.w / rect.h).toBeCloseTo(1.586, 5)
    expect(rect.x).toBeGreaterThanOrEqual(0)
    expect(rect.y).toBeGreaterThanOrEqual(0)
  })
})

describe('evaluatePreviewQuad', () => {
  it('accepts a well-framed, orthogonal DNI-ratio quad', () => {
    const result = evaluatePreviewQuad(GOOD, 640, 480)
    expect(result.ready).toBe(true)
    expect(result.aspectRatio).toBeCloseTo(1.586, 2)
    expect(result.coverage).toBeGreaterThan(0.15)
    expect(result.maxCornerDeviationDeg).toBeLessThan(1)
  })

  it('accepts the same quad rotated 90 degrees (portrait holding)', () => {
    // 302.5 wide x 460 tall => height/width = 1.52, within tolerance of 1.586.
    const portrait: Quad = [
      { x: 168.75, y: 10 },
      { x: 471.25, y: 10 },
      { x: 471.25, y: 470 },
      { x: 168.75, y: 470 },
    ]
    expect(evaluatePreviewQuad(portrait, 640, 480).ready).toBe(true)
  })

  it('rejects a quad with the wrong aspect ratio (32:26)', () => {
    const smallRatio: Quad = [
      { x: 80, y: 45 },
      { x: 560, y: 45 },
      { x: 560, y: 435 },
      { x: 80, y: 435 },
    ] // 480 x 390 = 1.231
    expect(evaluatePreviewQuad(smallRatio, 640, 480).ready).toBe(false)
  })

  it('accepts a quad whose aspect is 15% off (tilted, still shootable)', () => {
    // 480 x 355.6 => aspect 1.35, 14.9% below the 1.586 guide ratio.
    const tilted: Quad = [
      { x: 80, y: 62.2 },
      { x: 560, y: 62.2 },
      { x: 560, y: 417.8 },
      { x: 80, y: 417.8 },
    ]
    expect(evaluatePreviewQuad(tilted, 640, 480).ready).toBe(true)
  })

  it('accepts a moderately tilted quad (~15° corner deviation, 1.2:1 opposite sides)', () => {
    // Right side leans 15° off vertical; user can straighten it in the editor.
    const tilted: Quad = [
      { x: 80, y: 90 },
      { x: 560, y: 90 },
      { x: 479.6, y: 390 },
      { x: 80, y: 390 },
    ]
    const result = evaluatePreviewQuad(tilted, 640, 480)
    expect(result.ready).toBe(true)
    expect(result.maxCornerDeviationDeg).toBeGreaterThan(12)
    expect(result.maxCornerDeviationDeg).toBeLessThan(18)
    expect(result.oppositeSideRatio).toBeGreaterThan(1.15)
  })

  it('rejects a skewed (non-orthogonal) quad', () => {
    const skewed: Quad = [
      { x: 80, y: 45 },
      { x: 560, y: 180 },
      { x: 560, y: 435 },
      { x: 80, y: 300 },
    ]
    expect(evaluatePreviewQuad(skewed, 640, 480).ready).toBe(false)
    expect(evaluatePreviewQuad(skewed, 640, 480).maxCornerDeviationDeg).toBeGreaterThan(12)
  })

  it('rejects a quad that is too small', () => {
    const small: Quad = [
      { x: 300, y: 220 },
      { x: 360, y: 220 },
      { x: 360, y: 268 },
      { x: 300, y: 268 },
    ]
    expect(evaluatePreviewQuad(small, 640, 480).ready).toBe(false)
  })

  it('rejects a quad touching the frame edge', () => {
    const edge: Quad = [
      { x: 0, y: 45 },
      { x: 560, y: 45 },
      { x: 560, y: 435 },
      { x: 0, y: 435 },
    ]
    expect(evaluatePreviewQuad(edge, 640, 480).ready).toBe(false)
  })

  it('rejects a non-convex / degenerate quad', () => {
    const bowtie: Quad = [
      { x: 80, y: 45 },
      { x: 560, y: 435 },
      { x: 560, y: 45 },
      { x: 80, y: 435 },
    ]
    expect(evaluatePreviewQuad(bowtie, 640, 480).ready).toBe(false)
  })

  it('rejects non-finite coordinates', () => {
    const bad: Quad = [
      { x: NaN, y: 45 },
      { x: 560, y: 45 },
      { x: 560, y: 435 },
      { x: 80, y: 435 },
    ]
    expect(evaluatePreviewQuad(bad, 640, 480).ready).toBe(false)
  })
})

describe('createStabilityTracker', () => {
  it('fires only after the required number of consecutive ready frames', () => {
    const tracker = createStabilityTracker(3)
    expect(tracker.observe(true)).toBe(false)
    expect(tracker.observe(true)).toBe(false)
    expect(tracker.observe(true)).toBe(true)
  })

  it('resets on a non-ready frame', () => {
    const tracker = createStabilityTracker(3)
    expect(tracker.observe(true)).toBe(false)
    expect(tracker.observe(true)).toBe(false)
    expect(tracker.observe(false)).toBe(false)
    expect(tracker.observe(true)).toBe(false)
    expect(tracker.observe(true)).toBe(false)
    expect(tracker.observe(true)).toBe(true)
  })

  it('reset() clears accumulated frames', () => {
    const tracker = createStabilityTracker(2)
    expect(tracker.observe(true)).toBe(false)
    tracker.reset()
    expect(tracker.observe(true)).toBe(false)
    expect(tracker.observe(true)).toBe(true)
  })
})

describe('computeDisplayRect', () => {
  it('returns the letterboxed rect for a video rendered with object-contain', () => {
    expect(computeDisplayRect(640, 480, 800, 400)).toEqual({ x: 133.33333333333331, y: 0, w: 533.3333333333334, h: 400 })
  })

  it('returns the container when sizes match', () => {
    expect(computeDisplayRect(640, 480, 640, 480)).toEqual({ x: 0, y: 0, w: 640, h: 480 })
  })
})

describe('cornersToQuad', () => {
  it('orders scanic corners as TL, TR, BR, BL', () => {
    const quad = cornersToQuad({
      topLeft: { x: 1, y: 2 },
      topRight: { x: 3, y: 4 },
      bottomRight: { x: 5, y: 6 },
      bottomLeft: { x: 7, y: 8 },
    })
    expect(quad).toEqual([
      { x: 1, y: 2 },
      { x: 3, y: 4 },
      { x: 5, y: 6 },
      { x: 7, y: 8 },
    ])
  })
})

describe('offsetQuad', () => {
  it('shifts every corner by the guide origin (crop -> full frame)', () => {
    const cropped: Quad = [
      { x: 42, y: 26.75 },
      { x: 522, y: 26.75 },
      { x: 522, y: 329.25 },
      { x: 42, y: 329.25 },
    ]
    expect(offsetQuad(cropped, 38, 62)).toEqual(GOOD)
    // Input is not mutated.
    expect(cropped[0]).toEqual({ x: 42, y: 26.75 })
  })
})

describe('clampGuideRect', () => {
  it('integerises a fractional guide', () => {
    expect(clampGuideRect({ x: 38.4, y: 62.45, w: 563.2, h: 355.09 }, 640, 480)).toEqual({
      x: 38,
      y: 62,
      w: 563,
      h: 355,
    })
  })

  it('clamps an out-of-frame guide inside the frame', () => {
    const clamped = clampGuideRect({ x: -10, y: 500, w: 100, h: 100 }, 640, 480)
    expect(clamped.x).toBeGreaterThanOrEqual(0)
    expect(clamped.y).toBeLessThanOrEqual(479)
    expect(clamped.x + clamped.w).toBeLessThanOrEqual(640)
    expect(clamped.y + clamped.h).toBeLessThanOrEqual(480)
    expect(clamped.w).toBeGreaterThanOrEqual(1)
    expect(clamped.h).toBeGreaterThanOrEqual(1)
  })
})

describe('drawGuideCrop', () => {
  function fakeCanvas(ctx: { drawImage: ReturnType<typeof vi.fn> | null }) {
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ctx.drawImage ? { drawImage: ctx.drawImage } : null),
    }
    return canvas
  }

  it('draws the guide sub-rect of the video onto the canvas at its own size', () => {
    const drawImage = vi.fn()
    const canvas = fakeCanvas({ drawImage })
    const video = { videoWidth: 640, videoHeight: 480 } as unknown as HTMLVideoElement
    const guide = { x: 38, y: 62, w: 563, h: 355 }
    const result = drawGuideCrop(video, guide, canvas as unknown as HTMLCanvasElement)
    expect(result).toBe(canvas)
    expect(canvas.width).toBe(563)
    expect(canvas.height).toBe(355)
    expect(drawImage).toHaveBeenCalledWith(video, 38, 62, 563, 355, 0, 0, 563, 355)
  })

  it('returns null when the canvas has no 2d context (degrade to manual)', () => {
    const canvas = fakeCanvas({ drawImage: null })
    const video = {} as HTMLVideoElement
    expect(drawGuideCrop(video, { x: 0, y: 0, w: 10, h: 10 }, canvas as unknown as HTMLCanvasElement)).toBeNull()
  })
})

describe('quadToCornerPoints', () => {
  it('is the inverse of cornersToQuad (TL, TR, BR, BL order)', () => {
    const points = {
      topLeft: { x: 1, y: 2 },
      topRight: { x: 3, y: 4 },
      bottomRight: { x: 5, y: 6 },
      bottomLeft: { x: 7, y: 8 },
    }
    expect(quadToCornerPoints(cornersToQuad(points))).toEqual(points)
    expect(cornersToQuad(quadToCornerPoints(GOOD))).toEqual(GOOD)
  })
})

describe('mapQuadToDisplay', () => {
  it('maps video-pixel corners into the letterboxed display rect', () => {
    // Container 800x400, video 640x480 => scale 5/6, display 533.3x400 at (133.3, 0).
    const mapped = mapQuadToDisplay(GOOD, 640, 480, 800, 400)
    expect(mapped[0].x).toBeCloseTo(200)
    expect(mapped[0].y).toBeCloseTo(73.9583, 4)
    expect(mapped[1].x).toBeCloseTo(600)
    expect(mapped[1].y).toBeCloseTo(73.9583, 4)
    expect(mapped[2].x).toBeCloseTo(600)
    expect(mapped[2].y).toBeCloseTo(326.0417, 4)
  })

  it('is identity when container matches video size', () => {
    expect(mapQuadToDisplay(GOOD, 640, 480, 640, 480)).toEqual(GOOD)
  })
})
