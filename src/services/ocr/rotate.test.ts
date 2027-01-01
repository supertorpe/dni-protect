import { describe, expect, it } from 'vitest'
import type { Quad } from '../../models/types'
import { mapQuadBackFromCw, mapQuadForwardToCw } from './rotate'

// 90° CW rotation: original W×H → rotated H×W.
// Forward: original (x, y) → rotated (H-1-y, x).
// Backward: rotated (x', y') → original (y', H-1-x').

describe('mapQuadBackFromCw', () => {
  it('maps CW-rotated corners back to original coordinates', () => {
    // 4×2 original (W=4, H=2), CW-rotated becomes 2×4.
    // Rotated corners (in rotated 2×4 space):
    // TL (0, 0) → original (0, 2-1-0) = (0, 1)
    // TR (1, 0) → original (0, 2-1-1) = (0, 0)
    // BR (1, 3) → original (3, 2-1-1) = (3, 0)
    // BL (0, 3) → original (3, 2-1-0) = (3, 1)
    const srcW = 4
    const srcH = 2
    const rotatedQuad: Quad = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 3 },
      { x: 0, y: 3 },
    ]
    const original = mapQuadBackFromCw(rotatedQuad, srcW, srcH)
    expect(original[0]).toEqual({ x: 0, y: 1 })
    expect(original[1]).toEqual({ x: 0, y: 0 })
    expect(original[2]).toEqual({ x: 3, y: 0 })
    expect(original[3]).toEqual({ x: 3, y: 1 })
  })
})

describe('mapQuadForwardToCw', () => {
  it('maps original corners to CW-rotated coordinates', () => {
    // 4×2 original (W=4, H=2).
    // Original corners:
    // TL (0, 0) → rotated (2-1-0, 0) = (1, 0)
    // TR (3, 0) → rotated (2-1-0, 3) = (1, 3)
    // BR (3, 1) → rotated (2-1-1, 3) = (0, 3)
    // BL (0, 1) → rotated (2-1-1, 0) = (0, 0)
    const srcW = 4
    const srcH = 2
    const originalQuad: Quad = [
      { x: 0, y: 0 },
      { x: 3, y: 0 },
      { x: 3, y: 1 },
      { x: 0, y: 1 },
    ]
    const rotated = mapQuadForwardToCw(originalQuad, srcW, srcH)
    expect(rotated[0]).toEqual({ x: 1, y: 0 })
    expect(rotated[1]).toEqual({ x: 1, y: 3 })
    expect(rotated[2]).toEqual({ x: 0, y: 3 })
    expect(rotated[3]).toEqual({ x: 0, y: 0 })
  })
})

describe('forward∘inverse round-trip', () => {
  it('round-trips identity within 1e-9', () => {
    const srcW = 100
    const srcH = 50
    const quad: Quad = [
      { x: 10, y: 20 },
      { x: 90, y: 20 },
      { x: 90, y: 40 },
      { x: 10, y: 40 },
    ]
    const forward = mapQuadForwardToCw(quad, srcW, srcH)
    const back = mapQuadBackFromCw(forward, srcW, srcH)
    for (let i = 0; i < 4; i++) {
      expect(back[i].x).toBeCloseTo(quad[i].x, 9)
      expect(back[i].y).toBeCloseTo(quad[i].y, 9)
    }
  })
})