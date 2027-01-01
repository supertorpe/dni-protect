import { describe, expect, it } from 'vitest'
import { defaultBarsForSide, defaultBarsForFront, defaultBarsForBack } from './defaults'

describe('defaultBarsForFront', () => {
  it('returns exactly 3 bars', () => {
    const bars = defaultBarsForFront()
    expect(bars).toHaveLength(3)
  })

  it('all normalized coords within 0-1', () => {
    const bars = defaultBarsForFront()
    for (const bar of bars) {
      expect(bar.x).toBeGreaterThanOrEqual(0)
      expect(bar.x).toBeLessThanOrEqual(1)
      expect(bar.y).toBeGreaterThanOrEqual(0)
      expect(bar.y).toBeLessThanOrEqual(1)
      expect(bar.w).toBeGreaterThan(0)
      expect(bar.w).toBeLessThanOrEqual(1)
      expect(bar.h).toBeGreaterThan(0)
      expect(bar.h).toBeLessThanOrEqual(1)
      expect(bar.x + bar.w).toBeLessThanOrEqual(1)
      expect(bar.y + bar.h).toBeLessThanOrEqual(1)
    }
  })

  it('ids are stable and descriptive', () => {
    const bars = defaultBarsForFront()
    expect(bars.map((b) => b.id)).toEqual([
      'default-front-emision',
      'default-front-validez',
      'default-front-soporte',
    ])
  })

  it('all bars have source=default and side=front', () => {
    const bars = defaultBarsForFront()
    for (const bar of bars) {
      expect(bar.source).toBe('default')
      expect(bar.side).toBe('front')
    }
  })
})

describe('defaultBarsForBack', () => {
  it('returns exactly 1 bar', () => {
    const bars = defaultBarsForBack()
    expect(bars).toHaveLength(1)
  })

  it('all normalized coords within 0-1', () => {
    const bars = defaultBarsForBack()
    for (const bar of bars) {
      expect(bar.x).toBeGreaterThanOrEqual(0)
      expect(bar.x).toBeLessThanOrEqual(1)
      expect(bar.y).toBeGreaterThanOrEqual(0)
      expect(bar.y).toBeLessThanOrEqual(1)
      expect(bar.w).toBeGreaterThan(0)
      expect(bar.w).toBeLessThanOrEqual(1)
      expect(bar.h).toBeGreaterThan(0)
      expect(bar.h).toBeLessThanOrEqual(1)
      expect(bar.x + bar.w).toBeLessThanOrEqual(1)
      expect(bar.y + bar.h).toBeLessThanOrEqual(1)
    }
  })

  it('id is stable', () => {
    const bars = defaultBarsForBack()
    expect(bars[0].id).toBe('default-back-equipo')
  })

  it('bar has source=default and side=back', () => {
    const bars = defaultBarsForBack()
    expect(bars[0].source).toBe('default')
    expect(bars[0].side).toBe('back')
  })
})

// Value-only geometry contract (spec §7.1).
//
// Measured off the corrected canvases the app produces for the sample photos
// (frontal-dni-40.jpeg → 940×576, Reverso-DNI-40.jpeg → 932×588) in Chrome
// DevTools: ink-bounding boxes (luminance < 120) inside windows chosen to
// exclude the printed label. LABEL_ZONES are the ink boxes of the label text;
// VALUE_WINDOWS are the ink boxes of the value text. A default bar must
// (a) fully cover its value window and (b) not intersect any label zone.
const VALUE_WINDOWS: Record<string, { x0: number; y0: number; x1: number; y1: number }> = {
  'default-front-emision': { x0: 377 / 940, y0: 363 / 576, x1: 537 / 940, y1: 386 / 576 },
  'default-front-validez': { x0: 564 / 940, y0: 363 / 576, x1: 724 / 940, y1: 386 / 576 },
  'default-front-soporte': { x0: 379 / 940, y0: 422 / 576, x1: 527 / 940, y1: 443 / 576 },
  // Back (Reverso-DNI-40.jpeg, card edges x 22–982, y 14–618): value
  // ink x 59–80, y 190–339 normalized by the card extent.
  'default-back-equipo': { x0: 37 / 960, y0: 176 / 604, x1: 58 / 960, y1: 325 / 604 },
}

const LABEL_ZONES: Record<string, { x0: number; y0: number; x1: number; y1: number }> = {
  // Front: EMISIÓN / VALIDEZ label row, and NUM SOPORTE label row.
  'default-front-emision': { x0: 375 / 940, y0: 348 / 576, x1: 433 / 940, y1: 359 / 576 },
  'default-front-validez': { x0: 558 / 940, y0: 348 / 576, x1: 617 / 940, y1: 359 / 576 },
  'default-front-soporte': { x0: 375 / 940, y0: 400 / 576, x1: 481 / 940, y1: 413 / 576 },
  // Back: the vertical EQUIPO label column, left of the numeric value
  // (ink x 39–52, y 240–291 on the sample, normalized by card extent).
  'default-back-equipo': { x0: 17 / 960, y0: 226 / 604, x1: 30 / 960, y1: 277 / 604 },
}

function intersects(
  a: { x: number; y: number; w: number; h: number },
  z: { x0: number; y0: number; x1: number; y1: number },
): boolean {
  return a.x < z.x1 && a.x + a.w > z.x0 && a.y < z.y1 && a.y + a.h > z.y0
}

describe('value-only geometry', () => {
  it.each([
    ['default-front-emision', defaultBarsForFront],
    ['default-front-validez', defaultBarsForFront],
    ['default-front-soporte', defaultBarsForFront],
    ['default-back-equipo', defaultBarsForBack],
  ])('%s fully covers its measured value window', (id, factory) => {
    const bar = factory().find((b) => b.id === id)!
    const win = VALUE_WINDOWS[id]
    expect(bar.x).toBeLessThanOrEqual(win.x0)
    expect(bar.x + bar.w).toBeGreaterThanOrEqual(win.x1)
    expect(bar.y).toBeLessThanOrEqual(win.y0)
    expect(bar.y + bar.h).toBeGreaterThanOrEqual(win.y1)
  })

  it.each([
    ['default-front-emision', defaultBarsForFront],
    ['default-front-validez', defaultBarsForFront],
    ['default-front-soporte', defaultBarsForFront],
    ['default-back-equipo', defaultBarsForBack],
  ])('%s does not intersect its printed label', (id, factory) => {
    const bar = factory().find((b) => b.id === id)!
    expect(intersects(bar, LABEL_ZONES[id])).toBe(false)
  })
})

describe('defaultBarsForSide', () => {
  it('returns front bars for front', () => {
    const front = defaultBarsForSide('front')
    expect(front).toHaveLength(3)
    expect(front[0].id).toBe('default-front-emision')
  })

  it('returns back bars for back', () => {
    const back = defaultBarsForSide('back')
    expect(back).toHaveLength(1)
    expect(back[0].id).toBe('default-back-equipo')
  })
})