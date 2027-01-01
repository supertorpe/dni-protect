import { describe, expect, it } from 'vitest'
import type { Quad } from '../models/types'
import { defaultInsetQuad, quadArea } from './geometry'

const square: Quad = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
]

describe('quadArea', () => {
  it('is 1 for the unit square', () => {
    expect(quadArea(square)).toBeCloseTo(1, 10)
  })

  it('is 0 for a degenerate (collapses to a line) quad', () => {
    const line: Quad = [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 2 },
      { x: 1, y: 1 },
    ]
    expect(quadArea(line)).toBeCloseTo(0, 10)
  })
})

describe('defaultInsetQuad', () => {
  it('insets every edge by the ratio of each dimension', () => {
    const q = defaultInsetQuad(100, 200, 0.1)
    expect(q).toEqual([
      { x: 10, y: 20 },
      { x: 90, y: 20 },
      { x: 90, y: 180 },
      { x: 10, y: 180 },
    ])
  })
})
