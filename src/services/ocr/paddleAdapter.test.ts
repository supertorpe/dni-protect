import { describe, expect, it } from 'vitest'
import { normalizePredictResults } from './paddleAdapter'

const item = { text: '12345678Z', score: 0.9, poly: [[0, 0], [10, 0], [10, 5], [0, 5]] as Array<[number, number]> }

describe('normalizePredictResults (F-14 SDK-shape adapter)', () => {
  it('returns the first page items when the SDK shape is intact', () => {
    expect(normalizePredictResults([{ items: [item] }, { items: [] }])).toEqual([item])
  })

  it('returns [] for non-array or empty SDK output', () => {
    expect(normalizePredictResults(undefined)).toEqual([])
    expect(normalizePredictResults(null)).toEqual([])
    expect(normalizePredictResults('nope')).toEqual([])
    expect(normalizePredictResults([])).toEqual([])
  })

  it('returns [] when the first page has no items array', () => {
    expect(normalizePredictResults([{}])).toEqual([])
    expect(normalizePredictResults([{ items: 'nope' }])).toEqual([])
  })

  it('drops malformed items instead of passing SDK junk downstream', () => {
    const mixed = [
      item,
      { text: 42, score: 0.5, poly: [] },
      { text: 'ok', score: Number.NaN, poly: [] },
      { text: 'ok', score: 0.5, poly: 'nope' },
      { text: 'ok', score: 0.5, poly: [[0, 0], ['x', 1]] },
      null,
    ]
    expect(normalizePredictResults([{ items: mixed }])).toEqual([item])
  })
})
