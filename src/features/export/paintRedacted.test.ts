import { describe, expect, it } from 'vitest'
import type { RedactionBar } from '../../models/types'
import { REDACTION_COLOR, DEFAULT_WATERMARK } from '../../models/constants'
import { makeRecordingCtx } from '../../test/canvasRecording'
import { paintRedacted } from './exportDocument'

function makeBar(x: number, y: number, w: number, h: number): RedactionBar {
  return { id: 'bar-1', side: 'front', x, y, w, h, source: 'manual' }
}

const IMAGE = { width: 400, height: 200 } as HTMLCanvasElement

const callsOf = (method: string) => (ctx: ReturnType<typeof makeRecordingCtx>) =>
  ctx.calls.filter((c) => c.method === method)

describe('paintRedacted', () => {
  it('paints image, bars, and watermark from explicit inputs alone', () => {
    const ctx = makeRecordingCtx()

    paintRedacted(ctx, {
      image: IMAGE,
      width: 400,
      height: 200,
      bars: [makeBar(0.25, 0.5, 0.5, 0.25)],
      watermark: { ...DEFAULT_WATERMARK, text: 'PROTEGIDO' },
      bw: true,
    })

    // The image is drawn first, under the grayscale filter.
    const draws = callsOf('drawImage')(ctx)
    expect(draws).toHaveLength(1)
    expect(draws[0].args[0]).toBe(IMAGE)
    expect(draws[0].args.slice(1)).toEqual([0, 0])
    expect(draws[0].style.filter).toBe('grayscale(1)')

    // Every bar is painted opaque in the redaction gray, normalized to pixels.
    const rects = callsOf('fillRect')(ctx)
    expect(rects).toHaveLength(1)
    expect(rects[0].args).toEqual([100, 100, 200, 50])
    expect(rects[0].style.fillStyle).toBe(REDACTION_COLOR)

    // The watermark is painted after the bars.
    const texts = callsOf('fillText')(ctx)
    expect(texts).toHaveLength(1)
    expect(texts[0].args[0]).toBe('PROTEGIDO')
    const barIndex = ctx.calls.findIndex((c) => c.method === 'fillRect')
    const textIndex = ctx.calls.findIndex((c) => c.method === 'fillText')
    expect(barIndex).toBeLessThan(textIndex)
  })

  it('paints only the image when there are no bars and no watermark', () => {
    const ctx = makeRecordingCtx()

    paintRedacted(ctx, {
      image: IMAGE,
      width: 400,
      height: 200,
      bars: [],
      watermark: { ...DEFAULT_WATERMARK, text: '' },
      bw: false,
    })

    expect(callsOf('fillRect')(ctx)).toHaveLength(0)
    expect(callsOf('fillText')(ctx)).toHaveLength(0)
    const draws = callsOf('drawImage')(ctx)
    expect(draws).toHaveLength(1)
    expect(draws[0].style.filter).toBe('none')
  })

  it('scales bar coordinates to the given canvas dimensions', () => {
    const ctx = makeRecordingCtx()

    paintRedacted(ctx, {
      image: IMAGE,
      width: 1000,
      height: 500,
      bars: [makeBar(0.1, 0.2, 0.3, 0.4)],
      watermark: { ...DEFAULT_WATERMARK, text: '  ' },
      bw: false,
    })

    const rects = callsOf('fillRect')(ctx)
    expect(rects).toHaveLength(1)
    expect(rects[0].args).toEqual([100, 100, 300, 200])
    // A blank watermark paints nothing.
    expect(callsOf('fillText')(ctx)).toHaveLength(0)
  })
})