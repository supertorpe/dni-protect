import { describe, expect, it } from 'vitest'
import { computeDownscale, MAX_OCR_SIDE } from './downscale'

describe('computeDownscale', () => {
  it('leaves images at or below the max side untouched', () => {
    expect(computeDownscale(1000, 600)).toEqual({ width: 1000, height: 600, scale: 1 })
    expect(computeDownscale(MAX_OCR_SIDE, 300)).toEqual({ width: MAX_OCR_SIDE, height: 300, scale: 1 })
  })

  it('downscales a 12 MP photo to ≤1600px on the longest side', () => {
    // 4000×3000 → scale 0.4 → 1600×1200.
    const plan = computeDownscale(4000, 3000)
    expect(plan.scale).toBeCloseTo(0.4)
    expect(plan.width).toBe(1600)
    expect(plan.height).toBe(1200)
  })

  it('respects the longest side regardless of orientation', () => {
    // Portrait: height is the longest side.
    const plan = computeDownscale(2400, 3200)
    expect(plan.width).toBe(1200)
    expect(plan.height).toBe(1600)
    expect(plan.scale).toBeCloseTo(0.5)
  })

  it('honours a custom max side', () => {
    const plan = computeDownscale(2000, 1000, 1000)
    expect(plan.scale).toBeCloseTo(0.5)
    expect(plan.width).toBe(1000)
    expect(plan.height).toBe(500)
  })

  it('rounds dimensions to integers', () => {
    const plan = computeDownscale(3000, 2000, 1600)
    expect(Number.isInteger(plan.width)).toBe(true)
    expect(Number.isInteger(plan.height)).toBe(true)
    // 3000×2000 → 0.5333… → 1600×1067.
    expect(plan.width).toBe(1600)
    expect(plan.height).toBe(1067)
  })
})