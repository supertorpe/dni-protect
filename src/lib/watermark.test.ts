import { describe, expect, it } from 'vitest'
import { drawWatermark } from './watermark'
import { DEFAULT_WATERMARK, WATERMARK_COLOR } from '../models/constants'
import type { WatermarkState } from '../models/types'

/**
 * Minimal canvas-context spy: records the calls drawWatermark makes so the
 * box model (position, wrapping, font size) can be asserted without a real
 * rasterizer.
 */
function makeCtx() {
  const calls: { op: string; args: unknown[] }[] = []
  const ctx = {
    font: '',
    fillStyle: '',
    textAlign: '',
    textBaseline: '',
    measureText: (text: string) => {
      // Deterministic fake metrics: 0.5 * fontSize per char is unavailable
      // here (font string parsing); approximate with a fixed advance.
      const size = parseFloat(ctx.font.split(' ')[1] ?? '16')
      return { width: text.length * size * 0.5 }
    },
    fillText: (...args: unknown[]) => calls.push({ op: 'fillText', args }),
  }
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls }
}

const W = 940
const H = 576

describe('drawWatermark (box model)', () => {
  it('draws nothing for empty or whitespace text', () => {
    for (const text of ['', '   ']) {
      const { ctx, calls } = makeCtx()
      drawWatermark(ctx, W, H, { ...DEFAULT_WATERMARK, text })
      expect(calls.filter((c) => c.op === 'fillText')).toHaveLength(0)
    }
  })

  it('sizes the font as a fraction of canvas width', () => {
    const { ctx, calls } = makeCtx()
    drawWatermark(ctx, W, H, { ...DEFAULT_WATERMARK, text: 'KOPIA' })
    const font = (ctx as unknown as { font: string }).font
    const size = parseFloat(font.split(' ')[1])
    expect(size).toBeCloseTo(DEFAULT_WATERMARK.fontSize * W, 5)
    expect(calls.filter((c) => c.op === 'fillText')).toHaveLength(1)
  })

  it('centers the line block horizontally inside the box', () => {
    const wm: WatermarkState = { ...DEFAULT_WATERMARK, text: 'KOPIA', x: 0.2, y: 0.3, w: 0.5, h: 0.2 }
    const { ctx, calls } = makeCtx()
    drawWatermark(ctx, W, H, wm)
    const fills = calls.filter((c) => c.op === 'fillText')
    expect(fills).toHaveLength(1)
    expect((ctx as unknown as { textAlign: string }).textAlign).toBe('center')
    // Box center x = (0.2 + 0.5/2) * 940 = 423
    expect(fills[0].args[1]).toBeCloseTo((wm.x + wm.w / 2) * W, 5)
  })

  it('centers the line block vertically inside the box', () => {
    const wm: WatermarkState = { ...DEFAULT_WATERMARK, text: 'KOPIA', x: 0.1, y: 0.4, w: 0.8, h: 0.3 }
    const { ctx, calls } = makeCtx()
    drawWatermark(ctx, W, H, wm)
    const fills = calls.filter((c) => c.op === 'fillText')
    expect(fills).toHaveLength(1)
    // Single line: baseline middle at box center y = (0.4 + 0.3/2) * 576 = 316.8
    expect(fills[0].args[2]).toBeCloseTo((wm.y + wm.h / 2) * H, 5)
    expect((ctx as unknown as { textBaseline: string }).textBaseline).toBe('middle')
  })

  it('wraps long text inside the box width', () => {
    const wm: WatermarkState = { ...DEFAULT_WATERMARK, text: 'ALPHA BETA GAMMA DELTA EPSILON', w: 0.3 }
    const { ctx, calls } = makeCtx()
    drawWatermark(ctx, W, H, wm)
    const fills = calls.filter((c) => c.op === 'fillText')
    expect(fills.length).toBeGreaterThan(1)
    // No single line may exceed the box width.
    const size = parseFloat((ctx as unknown as { font: string }).font.split(' ')[1])
    for (const f of fills) {
      const measured = (f.args[0] as string).length * size * 0.5
      expect(measured).toBeLessThanOrEqual(wm.w * W + 0.001)
    }
    // Lines stack with 1.2x font leading, centered on the box.
    const ys = fills.map((f) => f.args[2] as number)
    for (let i = 1; i < ys.length; i++) {
      expect(ys[i] - ys[i - 1]).toBeCloseTo(size * 1.2, 5)
    }
    const center = (wm.y + wm.h / 2) * H
    const mid = (ys[0] + ys[ys.length - 1]) / 2
    expect(mid).toBeCloseTo(center, 5)
  })

  it('paints in the watermark color', () => {
    const { ctx } = makeCtx()
    drawWatermark(ctx, W, H, { ...DEFAULT_WATERMARK, text: 'KOPIA' })
    expect((ctx as unknown as { fillStyle: string }).fillStyle).toBe(WATERMARK_COLOR)
  })
})