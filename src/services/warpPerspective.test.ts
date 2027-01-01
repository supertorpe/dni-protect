import { describe, expect, it } from 'vitest'
import type { Quad } from '../models/types'
import {
  applyHomography,
  computeWarpSize,
  cropDocument,
  findHomography,
  quadOutputSize,
} from './warpPerspective'

const unit: Quad = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
]

describe('computeWarpSize', () => {
  it('caps the long edge at maxDim and reports the scale', () => {
    const { width, height, scale } = computeWarpSize(4000, 3000, 2500)
    expect(scale).toBeCloseTo(0.625, 10)
    expect(width).toBe(2500)
    expect(height).toBe(1875)
  })

  it('does not upscale when already within maxDim', () => {
    const { width, height, scale } = computeWarpSize(1000, 500, 2500)
    expect(scale).toBe(1)
    expect(width).toBe(1000)
    expect(height).toBe(500)
  })

  // Safety net: the default cap (2500) must survive extraction into a named
  // constant — callers rely on the no-argument behaviour.
  it('caps the long edge at the default maxDim when omitted', () => {
    const { width, height, scale } = computeWarpSize(4000, 3000)
    expect(scale).toBeCloseTo(0.625, 10)
    expect(width).toBe(2500)
    expect(height).toBe(1875)
  })
})

describe('quadOutputSize', () => {
  it('derives output dimensions from the quad edge lengths', () => {
    const rect: Quad = [
      { x: 0, y: 0 },
      { x: 400, y: 0 },
      { x: 400, y: 250 },
      { x: 0, y: 250 },
    ]
    const { width, height } = quadOutputSize(rect, 2500)
    expect(width).toBe(400)
    expect(height).toBe(250)
  })

  it('uses the default maxDim when omitted', () => {
    const big: Quad = [
      { x: 0, y: 0 },
      { x: 5000, y: 0 },
      { x: 5000, y: 3000 },
      { x: 0, y: 3000 },
    ]
    const { width, height } = quadOutputSize(big)
    expect(width).toBe(2500)
    expect(height).toBe(1500)
  })
})

describe('findHomography', () => {
  it('is the identity for a square mapped to itself', () => {
    const H = findHomography(unit, unit)
    for (const p of unit) {
      const q = applyHomography(H, p.x, p.y)
      expect(q.x).toBeCloseTo(p.x, 6)
      expect(q.y).toBeCloseTo(p.y, 6)
    }
  })

  it('maps a unit square to a translated+scaled square', () => {
    const dst: Quad = [
      { x: 10, y: 10 },
      { x: 30, y: 10 },
      { x: 30, y: 30 },
      { x: 10, y: 30 },
    ]
    const H = findHomography(unit, dst)
    const origin = applyHomography(H, 0, 0)
    const far = applyHomography(H, 1, 1)
    expect(origin.x).toBeCloseTo(10, 6)
    expect(origin.y).toBeCloseTo(10, 6)
    expect(far.x).toBeCloseTo(30, 6)
    expect(far.y).toBeCloseTo(30, 6)
  })

  it('throws on a degenerate (all-identical) source', () => {
    const degenerate: Quad = [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ]
    expect(() => findHomography(degenerate, unit)).toThrow()
  })
})

describe('cropDocument', () => {
  it('rejects a zero-area quad before touching any canvas', async () => {
    const zeroArea: Quad = [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 2 },
      { x: 3, y: 3 },
    ]
    await expect(cropDocument({} as CanvasImageSource, zeroArea)).rejects.toThrow(/degenerate/i)
  })
})