import { beforeEach, describe, expect, it } from 'vitest'
import type { RedactionBar } from '../../models/types'
import { DEFAULT_WATERMARK } from '../../models/constants'
import {
  installRecordingCanvas,
  type RecordingCtx,
} from '../../test/canvasRecording'
import { renderFinal, type RedactedRenderInput } from './exportDocument'

// renderFinal is pure: it paints only its explicit input. These tests
// pin the observable painting behaviour through that entry point.

function fakeCrop(width: number, height: number): { canvas: HTMLCanvasElement; width: number; height: number } {
  return { canvas: { width, height } as HTMLCanvasElement, width, height }
}

function makeBar(x: number, y: number, w: number, h: number): RedactionBar {
  return { id: 'bar-1', side: 'front', x, y, w, h, source: 'manual' }
}

let recorders: RecordingCtx[] = []
let input: RedactedRenderInput

beforeEach(() => {
  recorders = installRecordingCanvas()
  input = {
    image: { width: 400, height: 200 } as HTMLCanvasElement,
    width: 400,
    height: 200,
    bars: [],
    watermark: { ...DEFAULT_WATERMARK, text: '' },
    bw: false,
  }
})


function renderAndRecord(): RecordingCtx {
  renderFinal(input)
  return recorders[recorders.length - 1]
}

const callsOf = (ctx: RecordingCtx, method: string) =>
  ctx.calls.filter((c) => c.method === method)

describe('renderFinal', () => {
  it('maps normalized bar rects onto pixel fillRect calls', () => {
    input.bars = [makeBar(0.25, 0.5, 0.5, 0.25)]

    const ctx = renderAndRecord()

    const rects = callsOf(ctx, 'fillRect')
    expect(rects).toHaveLength(1)
    expect(rects[0].args).toEqual([100, 100, 200, 50])
  })

  it('paints every bar in the opaque redaction gray #6b7280', () => {
    input.bars = [makeBar(0, 0, 0.5, 0.5), makeBar(0.5, 0.5, 0.5, 0.5)]

    const ctx = renderAndRecord()

    const rects = callsOf(ctx, 'fillRect')
    expect(rects).toHaveLength(2)
    for (const rect of rects) {
      expect(rect.style.fillStyle).toBe('#6b7280')
    }
  })

  it('draws the corrected image at the origin', () => {
    const crop = fakeCrop(400, 200)
    input.image = crop.canvas

    const ctx = renderAndRecord()

    const draws = callsOf(ctx, 'drawImage')
    expect(draws).toHaveLength(1)
    expect(draws[0].args[0]).toBe(crop.canvas)
    expect(draws[0].args.slice(1)).toEqual([0, 0])
  })

  it('applies the grayscale filter to the image when bw is on', () => {
    input.bw = true

    const ctx = renderAndRecord()

    expect(callsOf(ctx, 'drawImage')[0].style.filter).toBe('grayscale(1)')
  })

  it('leaves the filter off when bw is off', () => {
    input.bw = false

    const ctx = renderAndRecord()

    expect(callsOf(ctx, 'drawImage')[0].style.filter).toBe('none')
  })

  it('draws a single-line watermark centered in bold red (watermark color, distinct from bars)', () => {
    input.watermark = { ...DEFAULT_WATERMARK, text: 'PROTEGIDO' }

    const ctx = renderAndRecord()

    const texts = callsOf(ctx, 'fillText')
    expect(texts).toHaveLength(1)
    // Box model: fontSize = 0.045 * 400 = 18; default box centers the line at
    // ((0.1+0.8/2)*400, (0.6+0.3/2)*200) = (200, 150).
    expect(texts[0].args).toEqual(['PROTEGIDO', 200, 150])
    expect(texts[0].style.font).toBe('bold 18px sans-serif')
    expect(texts[0].style.fillStyle).toBe('#dc2626')
    expect(texts[0].style.textAlign).toBe('center')
    expect(texts[0].style.textBaseline).toBe('middle')
  })

  it('wraps a watermark wider than the box into multiple lines', () => {
    // Recording-ctx metrics: 10 px/char. The box is 0.8 * 400 = 320 px wide,
    // so 33 chars overflow and the following word starts a second line.
    input.watermark = { ...DEFAULT_WATERMARK, text: `${'A'.repeat(33)} B` }

    const ctx = renderAndRecord()

    const texts = callsOf(ctx, 'fillText')
    expect(texts.map((t) => t.args[0])).toEqual(['A'.repeat(33), 'B'])
    // Two lines, block centered on the box center y (150) with 1.2 * 18 px
    // leading.
    expect(texts[0].args[2]).toBeCloseTo(139.2, 5)
    expect(texts[1].args[2]).toBeCloseTo(160.8, 5)
  })

  it('paints nothing when the watermark is blank', () => {
    input.watermark = { ...DEFAULT_WATERMARK, text: '   ' }

    const ctx = renderAndRecord()

    expect(callsOf(ctx, 'fillText')).toHaveLength(0)
  })

  it('paints at the input dimensions', () => {
    input.width = 640
    input.height = 480
    const canvas = renderFinal(input)
    expect(canvas.width).toBe(640)
    expect(canvas.height).toBe(480)
  })
})
