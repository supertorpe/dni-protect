import { describe, expect, it } from 'vitest'
import {
  barFromField,
  hasSideEditsFor,
  mergeOcrBars,
  patchBar,
  patchWatermarkValue,
  stepWatermarkFontSize,
  withBar,
  withoutBar,
  withoutSuggestion,
} from './editor-ops'
import type { DetectedField, RedactionBar } from './types'
import { DEFAULT_WATERMARK, WATERMARK_FONT_MAX, WATERMARK_FONT_MIN } from './constants'
import { defaultBarsForSide } from './defaults'

function field(over: Partial<DetectedField> = {}): DetectedField {
  return {
    id: 's1',
    label: 'DNI',
    box: [
      { x: 100, y: 50 },
      { x: 300, y: 50 },
      { x: 300, y: 150 },
      { x: 100, y: 150 },
    ],
    text: '12345678Z',
    confidence: 0.9,
    side: 'front',
    pass: 'normal',
    ...over,
  }
}

const crop = { width: 1000, height: 500 } as never

describe('barFromField', () => {
  it('normalizes the box by the corrected canvas and marks the bar as ocr', () => {
    const bar = barFromField(field(), crop)
    expect(bar).toMatchObject({ side: 'front', x: 0.1, y: 0.1, w: 0.2, h: 0.2, source: 'ocr' })
    expect(bar.id).toMatch(/^bar-/)
  })
})

describe('mergeOcrBars', () => {
  // Front default EMISIÓN slot: x 0.399, y 0.625, w 0.176, h 0.05.
  const emisionOcr: RedactionBar = {
    id: 'ocr-emision',
    side: 'front',
    x: 0.41,
    y: 0.63,
    w: 0.16,
    h: 0.04,
    source: 'ocr',
  }
  const dniOcr: RedactionBar = {
    id: 'ocr-dni',
    side: 'front',
    x: 0.1,
    y: 0.1,
    w: 0.3,
    h: 0.08,
    source: 'ocr',
  }

  it('replaces an untouched default overlapped by an OCR bar and keeps the other defaults', () => {
    const merged = mergeOcrBars(defaultBarsForSide('front'), [emisionOcr], 'front')
    expect(merged).toHaveLength(3)
    expect(merged.map((b) => b.id)).toContain('ocr-emision')
    expect(merged.map((b) => b.id)).not.toContain('default-front-emision')
    expect(merged.map((b) => b.id)).toContain('default-front-validez')
    expect(merged.map((b) => b.id)).toContain('default-front-soporte')
    // The OCR box falls inside the slot, so the union is the slot
    // shifted up 0.008 (0.625 → 0.617) at unchanged height, and the
    // bar never covers less than the default it replaced.
    const accepted = merged.find((b) => b.id === 'ocr-emision')!
    expect(accepted.source).toBe('ocr')
    expect(accepted.x).toBe(0.399)
    expect(accepted.y).toBeCloseTo(0.617, 5)
    expect(accepted.w).toBeCloseTo(0.176, 5)
    expect(accepted.h).toBeCloseTo(0.05, 5)
  })

  it('expands an OCR bar that sits a few pixels inside the slot so no ink peeks above it', () => {
    // OCR boxes can land inside the true ink (here top 0.63 vs slot top
    // 0.625, right/bottom also tighter than the ink). The accepted bar
    // must reach the slot's padded top edge and be padded on the
    // other sides, not reproduce the tight OCR box verbatim.
    const tight: RedactionBar = {
      id: 'ocr-emision-tight',
      side: 'front',
      x: 0.42,
      y: 0.63,
      w: 0.15,
      h: 0.038,
      source: 'ocr',
    }
    const merged = mergeOcrBars(defaultBarsForSide('front'), [tight], 'front')
    const bar = merged.find((b) => b.id === 'ocr-emision-tight')!
    // Union with the slot: the bar reaches the slot's padded edges on
    // every side, not just the 0.005-padded OCR box, then is shifted
    // up 0.008 at unchanged height.
    expect(bar.x).toBe(0.399)
    expect(bar.y).toBeCloseTo(0.617, 5)
    expect(bar.w).toBeCloseTo(0.176, 5)
    expect(bar.h).toBeCloseTo(0.05, 5)
  })

  it('shifts a front bar up by 0.005 without making it taller', () => {
    // The slot top is only ~3px above the measured ink, and on real
    // cards the value sits a bit higher than the sample the slot was
    // measured from, so a bar at slot.y (0.625) still leaves the top
    // of the value visible. Shift the whole union rect up by 0.005 —
    // height stays the union height (0.05), bottom moves with the top.
    const merged = mergeOcrBars(defaultBarsForSide('front'), [emisionOcr], 'front')
    const bar = merged.find((b) => b.id === 'ocr-emision')!
    expect(bar.y).toBeCloseTo(0.617, 5)
    expect(bar.h).toBeCloseTo(0.05, 5)
    expect(bar.y + bar.h).toBeCloseTo(0.667, 5)
  })

  it('shifts a front bar up to an OCR top that sits just above the slot', () => {
    // Value found higher than the slot (top 0.62 vs slot 0.625, normal
    // value height): trust the padded OCR top instead of stopping at
    // the shifted slot top — the value would still peek above 0.62.
    const high: RedactionBar = {
      id: 'ocr-emision-high',
      side: 'front',
      x: 0.41,
      y: 0.62,
      w: 0.16,
      h: 0.04,
      source: 'ocr',
    }
    const merged = mergeOcrBars(defaultBarsForSide('front'), [high], 'front')
    const bar = merged.find((b) => b.id === 'ocr-emision-high')!
    expect(bar.y).toBeCloseTo(0.615, 5)
    expect(bar.h).toBeCloseTo(0.05, 5) // union height, unchanged by the shift
  })

  it('shifts a back bar up by 0.005 without making it taller', () => {
    const inset: RedactionBar = {
      id: 'ocr-equipo-top',
      side: 'back',
      x: 0.04,
      y: 0.32,
      w: 0.02,
      h: 0.18,
      source: 'ocr',
    }
    const merged = mergeOcrBars(defaultBarsForSide('back'), [inset], 'back')
    expect(merged[0].y).toBeCloseTo(0.278, 5) // union top 0.286, shifted by 0.008
    expect(merged[0].h).toBeCloseTo(0.256, 5) // union height, unchanged
    expect(merged[0].y + merged[0].h).toBeCloseTo(0.534, 5)
  })

  it('covers the whole slot when an OCR box is inset by more than the pad on the non-label edges', () => {
    // OCR box sits well inside the EMISIÓN slot (left 0.43 vs slot 0.399,
    // right 0.55 vs slot 0.575, bottom 0.67 vs slot 0.675) — a 0.005 pad
    // alone would leave the first/last characters exposed. The accepted
    // bar must contain the slot, not just the tight OCR box.
    const inset: RedactionBar = {
      id: 'ocr-emision-inset',
      side: 'front',
      x: 0.43,
      y: 0.64,
      w: 0.12,
      h: 0.03,
      source: 'ocr',
    }
    const merged = mergeOcrBars(defaultBarsForSide('front'), [inset], 'front')
    const bar = merged.find((b) => b.id === 'ocr-emision-inset')!
    expect(bar.x).toBeLessThanOrEqual(0.399)
    expect(bar.x + bar.w).toBeGreaterThanOrEqual(0.575)
    expect(bar.y).toBeCloseTo(0.617, 5)
    expect(bar.y + bar.h).toBeCloseTo(0.667, 5) // union bottom 0.675, shifted up with the top
  })

  it('keeps OCR extent beyond the slot while still covering the slot', () => {
    // Value found wider/lower than the hand-measured slot: the bar must
    // reach the padded OCR right edge (0.595) and the slot's left edge;
    // its bottom is the union bottom (0.685) shifted up with the top.
    const wide: RedactionBar = {
      id: 'ocr-emision-wide',
      side: 'front',
      x: 0.41,
      y: 0.63,
      w: 0.18,
      h: 0.05,
      source: 'ocr',
    }
    const merged = mergeOcrBars(defaultBarsForSide('front'), [wide], 'front')
    const bar = merged.find((b) => b.id === 'ocr-emision-wide')!
    expect(bar).toMatchObject({ x: 0.399, y: 0.617 })
    expect(bar.x + bar.w).toBeCloseTo(0.595, 5)
    expect(bar.y + bar.h).toBeCloseTo(0.677, 5)
  })

  it('covers the whole back slot when the rotated OCR box is inset vertically', () => {
    // EQUIPO slot: x 0.035, y 0.286, w 0.028, h 0.256 (bottom 0.542).
    // OCR box y 0.32–0.50 misses the top and bottom of the value column.
    const inset: RedactionBar = {
      id: 'ocr-equipo-inset',
      side: 'back',
      x: 0.04,
      y: 0.32,
      w: 0.02,
      h: 0.18,
      source: 'ocr',
    }
    const merged = mergeOcrBars(defaultBarsForSide('back'), [inset], 'back')
    expect(merged).toHaveLength(1)
    expect(merged[0]).toMatchObject({ id: 'ocr-equipo-inset', x: 0.035 })
    expect(merged[0].y).toBeLessThanOrEqual(0.286)
    expect(merged[0].y + merged[0].h).toBeCloseTo(0.534, 5) // union bottom 0.542, shifted up
    expect(merged[0].x + merged[0].w).toBeGreaterThanOrEqual(0.063)
  })

  it('drops an OCR bar with no default overlap and keeps all defaults', () => {
    // Only the three front value slots may gain OCR bars — a DNI number,
    // a name, a birth date or any other detected text gets no rectangle.
    const merged = mergeOcrBars(defaultBarsForSide('front'), [dniOcr], 'front')
    expect(merged).toEqual(defaultBarsForSide('front'))
  })

  it('drops a label-only OCR box sitting just above a value slot (value-only)', () => {
    const label: RedactionBar = {
      id: 'ocr-label',
      side: 'front',
      x: 0.41,
      y: 0.6,
      w: 0.16,
      h: 0.02, // ends at 0.62, above the EMISIÓN slot (y 0.625)
      source: 'ocr',
    }
    const merged = mergeOcrBars(defaultBarsForSide('front'), [label], 'front')
    expect(merged).toEqual(defaultBarsForSide('front'))
  })

  it('keeps only the first OCR bar claiming a slot', () => {
    const second: RedactionBar = { ...emisionOcr, id: 'ocr-emision-2', x: 0.42 }
    const merged = mergeOcrBars(defaultBarsForSide('front'), [emisionOcr, second], 'front')
    expect(merged.filter((b) => b.source === 'ocr')).toHaveLength(1)
    expect(merged.map((b) => b.id)).toContain('ocr-emision')
  })

  it('trims a front OCR box that merged the label above the value back to value-only', () => {
    // Rotated/normal OCR can return one box spanning label ink (y 0.604)
    // plus the value (ends 0.67). The accepted bar must start at the
    // slot's top edge shifted up by 0.008 (0.617), not cover the printed label.
    const combined: RedactionBar = {
      id: 'ocr-emision-combined',
      side: 'front',
      x: 0.401,
      y: 0.604,
      w: 0.17,
      h: 0.066,
      source: 'ocr',
    }
    const merged = mergeOcrBars(defaultBarsForSide('front'), [combined], 'front')
    const bar = merged.find((b) => b.id === 'ocr-emision-combined')!
    expect(bar.y).toBeCloseTo(0.617, 5)
    expect(bar.h).toBeCloseTo(0.05, 5) // union height, unchanged by the shift
    expect(bar.x).toBeCloseTo(0.396, 5)
    expect(bar.w).toBeCloseTo(0.18, 5)
  })

  it('trims a back OCR box that merged the EQUIPO label back to the numeric value only', () => {
    // The rotated pass can return one box for the whole left strip:
    // label column x 0.018–0.031 plus the value x 0.039–0.060. The
    // accepted bar must start at the slot's left edge (0.035), leaving
    // EQUIPO visible and covering only the number next to it.
    const combined: RedactionBar = {
      id: 'ocr-equipo-combined',
      side: 'back',
      x: 0.018,
      y: 0.291,
      w: 0.042, // ends at 0.06, the value's right edge
      h: 0.247,
      source: 'ocr',
    }
    const merged = mergeOcrBars(defaultBarsForSide('back'), [combined], 'back')
    expect(merged).toHaveLength(1)
    expect(merged[0]).toMatchObject({ id: 'ocr-equipo-combined', source: 'ocr', x: 0.035 })
    expect(merged[0].y).toBeCloseTo(0.278, 5) // union top shifted up by 0.008
    expect(merged[0].h).toBeCloseTo(0.257, 5) // union height, unchanged by the shift
    expect(merged[0].w).toBeCloseTo(0.03, 5) // right edge padded by 0.005
  })

  it('leaves the bars untouched when OCR finds nothing', () => {
    const current = defaultBarsForSide('front')
    expect(mergeOcrBars(current, [], 'front')).toBe(current)
  })

  it('preserves manual bars and user-moved defaults even when OCR overlaps them', () => {
    const defaults = defaultBarsForSide('front')
    const moved = { ...defaults[0], x: 0.45 } // user dragged EMISIÓN off its slot
    const manual: RedactionBar = { id: 'manual-1', side: 'front', x: 0.2, y: 0.2, w: 0.1, h: 0.05, source: 'manual' }
    const merged = mergeOcrBars([moved, manual, ...defaults.slice(1)], [emisionOcr], 'front')
    // The user-owned slot is not re-seeded from OCR.
    expect(merged).toEqual([moved, manual, ...defaults.slice(1)])
  })

  it('replaces a previous OCR bar on a re-run instead of duplicating it', () => {
    const first: RedactionBar = { ...emisionOcr, id: 'ocr-old' }
    const merged = mergeOcrBars([...defaultBarsForSide('front'), first], [emisionOcr], 'front')
    expect(merged.map((b) => b.id)).not.toContain('ocr-old')
    expect(merged.filter((b) => b.source === 'ocr')).toHaveLength(1)
    expect(merged).toHaveLength(3)
  })

  it('keeps a previous OCR bar when the re-run finds nothing for its slot', () => {
    const first: RedactionBar = { ...emisionOcr, id: 'ocr-old' }
    const merged = mergeOcrBars([...defaultBarsForSide('front'), first], [dniOcr], 'front')
    expect(merged).toContain(first)
    expect(merged.map((b) => b.id)).not.toContain('ocr-dni')
  })

  it('replaces the back EQUIPO default with a rotated-pass OCR bar and drops other back text', () => {
    // EQUIPO slot: x 0.035, y 0.286, w 0.028, h 0.256 (value column,
    // right of the label). The OCR box covers the value only.
    const equipoOcr: RedactionBar = {
      id: 'ocr-equipo',
      side: 'back',
      x: 0.04,
      y: 0.3,
      w: 0.02,
      h: 0.23,
      source: 'ocr',
    }
    const other: RedactionBar = {
      id: 'ocr-other',
      side: 'back',
      x: 0.3,
      y: 0.4,
      w: 0.2,
      h: 0.05,
      source: 'ocr',
    }
    const merged = mergeOcrBars(defaultBarsForSide('back'), [equipoOcr, other], 'back')
    expect(merged).toHaveLength(1)
    expect(merged[0]).toMatchObject({ id: 'ocr-equipo', source: 'ocr' })
  })
})

describe('bar array ops', () => {
  const bars: RedactionBar[] = [
    { id: 'a', side: 'front', x: 0, y: 0, w: 0.1, h: 0.1, source: 'manual' },
    { id: 'b', side: 'front', x: 0.5, y: 0.5, w: 0.1, h: 0.1, source: 'manual' },
  ]
  it('withBar appends without mutating', () => {
    const next = withBar(bars, { ...bars[0], id: 'c' })
    expect(next.map((b) => b.id)).toEqual(['a', 'b', 'c'])
    expect(bars).toHaveLength(2)
  })
  it('patchBar replaces only the matching bar', () => {
    const next = patchBar(bars, 'a', { x: 0.2, y: 0.2, w: 0.3, h: 0.3 })
    expect(next[0]).toMatchObject({ id: 'a', x: 0.2, y: 0.2, w: 0.3, h: 0.3 })
    expect(next[1]).toBe(bars[1])
  })
  it('withoutBar removes only the matching bar', () => {
    expect(withoutBar(bars, 'b').map((b) => b.id)).toEqual(['a'])
  })
  it('withoutSuggestion removes only the matching suggestion', () => {
    expect(withoutSuggestion([field(), field({ id: 's2' })], 's1').map((f) => f.id)).toEqual(['s2'])
  })
})

describe('stepWatermarkFontSize', () => {
  it('steps up and down', () => {
    expect(stepWatermarkFontSize(0.1, 1)).toBeCloseTo(0.11)
    expect(stepWatermarkFontSize(0.1, -1)).toBeCloseTo(0.09)
  })
  it('clamps at the model bounds', () => {
    expect(stepWatermarkFontSize(WATERMARK_FONT_MAX, 1)).toBe(WATERMARK_FONT_MAX)
    expect(stepWatermarkFontSize(WATERMARK_FONT_MIN, -1)).toBe(WATERMARK_FONT_MIN)
  })
})

describe('patchWatermarkValue', () => {
  it('merges the patch over the current value', () => {
    expect(patchWatermarkValue(DEFAULT_WATERMARK, { text: 'X' })).toMatchObject({
      ...DEFAULT_WATERMARK,
      text: 'X',
    })
  })
})

describe('hasSideEditsFor', () => {
  const base = {
    sources: { front: { width: 1, height: 1 }, back: null } as Record<'front' | 'back', unknown>,
    bars: { front: defaultBarsForSide('front'), back: [] } as Record<'front' | 'back', RedactionBar[]>,
    watermark: { front: { ...DEFAULT_WATERMARK }, back: { ...DEFAULT_WATERMARK } } as Record<
      'front' | 'back',
      (typeof DEFAULT_WATERMARK)
    >,
  }
  it('is false for untouched defaults', () => {
    expect(hasSideEditsFor('front', base.sources, base.bars, base.watermark)).toBe(false)
  })
  it('is false when the side has no source', () => {
    expect(hasSideEditsFor('back', base.sources, base.bars, base.watermark)).toBe(false)
  })
  it('is true when a bar moves', () => {
    const bars = { ...base.bars, front: [{ ...base.bars.front[0], x: 0.99 }, ...base.bars.front.slice(1)] }
    expect(hasSideEditsFor('front', base.sources, bars, base.watermark)).toBe(true)
  })
  it('is true when watermark text is set', () => {
    const watermark = { ...base.watermark, front: { ...DEFAULT_WATERMARK, text: 'USO EXCLUSIVO' } }
    expect(hasSideEditsFor('front', base.sources, base.bars, watermark)).toBe(true)
  })
})
