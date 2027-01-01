import { beforeEach, describe, expect, it } from 'vitest'
import { render } from '@solidjs/testing-library'
import type { CropResult, Quad, WatermarkState } from '../../models/types'
import { DEFAULT_WATERMARK } from '../../models/constants'
import {
  installRecordingCanvas,
  type RecordingCtx,
} from '../../test/canvasRecording'

// renderFinal paints only its explicit input, so the export path is driven
// with the same inputs as the editor preview.
import { renderFinal } from './exportDocument'
import { CanvasStage } from '../editor/CanvasStage'

function flush(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0))
}

function fakeCrop(width: number, height: number): CropResult {
  return {
    canvas: { width, height } as HTMLCanvasElement,
    quad: [] as unknown as Quad,
    width,
    height,
  }
}

const watermarkCalls = (ctx: RecordingCtx) =>
  ctx.calls.filter((c) => c.method === 'fillText')

let recorders: RecordingCtx[] = []

beforeEach(() => {
  recorders = installRecordingCanvas()
})

describe('watermark parity between preview and export', () => {
  it('draws the identical watermark in the editor preview and the export canvas', async () => {
    const text = 'DOCUMENTO PROTEGIDO'
    const wm: WatermarkState = { ...DEFAULT_WATERMARK, text }
    const crop = fakeCrop(400, 200)

    // Preview path: the on-screen stage canvas.
    render(() => (
      <CanvasStage
        crop={crop}
        bars={[]}
        bw={true}
        watermark={wm}
        onBarMove={() => {}}
        onBarRemove={() => {}}
        onWatermarkPatch={() => {}}
      />
    ))
    await flush()
    const preview = recorders.find((r) => watermarkCalls(r).length > 0)!

    // Export path: the canvas that gets baked into the exported file.
    renderFinal({ image: crop.canvas, width: crop.width, height: crop.height, bars: [], watermark: wm, bw: true })
    const exported = recorders[recorders.length - 1]

    // Guard against a vacuous pass: the watermark must actually be drawn.
    expect(watermarkCalls(preview).length).toBeGreaterThan(0)
    // Same text, positions, font, colour, and alignment on both paths.
    expect(watermarkCalls(exported)).toEqual(watermarkCalls(preview))
  })

  it('holds parity for a wrapped multi-line watermark', async () => {
    const wm: WatermarkState = { ...DEFAULT_WATERMARK, text: Array(5).fill('PROTEGIDO').join(' ') }
    const crop = fakeCrop(400, 200)

    render(() => (
      <CanvasStage
        crop={crop}
        bars={[]}
        bw={false}
        watermark={wm}
        onBarMove={() => {}}
        onBarRemove={() => {}}
        onWatermarkPatch={() => {}}
      />
    ))
    await flush()
    const preview = recorders.find((r) => watermarkCalls(r).length > 0)!

    renderFinal({ image: crop.canvas, width: crop.width, height: crop.height, bars: [], watermark: wm, bw: false })
    const exported = recorders[recorders.length - 1]

    // 48 chars at 10 px/char exceed the 320 px wrap limit → multiple lines.
    expect(watermarkCalls(preview).length).toBeGreaterThan(1)
    expect(watermarkCalls(exported)).toEqual(watermarkCalls(preview))
  })
})

describe('CanvasStage watermark layering', () => {
  it('paints the watermark on a canvas above the bar overlay, not under the bars', async () => {
    const wm: WatermarkState = { ...DEFAULT_WATERMARK, text: 'SOLO PARA RESERVA' }
    const crop = fakeCrop(400, 200)
    const { container } = render(() => (
      <CanvasStage
        crop={crop}
        bars={[{ id: 'b1', side: 'front', x: 0.4, y: 0.625, w: 0.16, h: 0.05, source: 'default' }]}
        bw={false}
        watermark={wm}
        onBarMove={() => {}}
        onBarRemove={() => {}}
        onWatermarkPatch={() => {}}
      />
    ))
    await flush()

    const canvases = container.querySelectorAll('canvas')
    expect(canvases).toHaveLength(2)
    const [main, watermarkCanvas] = [...canvases] as unknown as HTMLElement[]
    const barLayer = container.querySelector<HTMLElement>('.absolute.inset-0')!
    // DOM order is paint order for these siblings: watermark canvas must
    // come after the bar overlay so it is never covered by a bar.
    expect(barLayer.compareDocumentPosition(watermarkCanvas) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(watermarkCanvas.className).toContain('pointer-events-none')
    expect(watermarkCanvas.className).toContain('absolute')

    // Main canvas paints only the image; the overlay canvas paints only
    // the watermark.
    const mainRecorder = recorders.find((r) => r.calls.some((c) => c.method === 'drawImage'))!
    const watermarkRecorder = recorders.find((r) => watermarkCalls(r).length > 0)!
    expect(watermarkCalls(mainRecorder)).toHaveLength(0)
    expect(watermarkCalls(watermarkRecorder).length).toBeGreaterThan(0)
    expect(main).not.toBe(watermarkCanvas)
  })
})

describe('CanvasStage sizing', () => {
  it('falls back to the DNI card aspect ratio (1.586) when there is no crop yet', () => {
    const { container } = render(() => (
      <CanvasStage
        crop={null}
        bars={[]}
        bw={false}
        watermark={{ ...DEFAULT_WATERMARK, text: '' }}
        onBarMove={() => {}}
        onBarRemove={() => {}}
        onWatermarkPatch={() => {}}
      />
    ))
    const root = container.firstElementChild as HTMLElement
    // jsdom serializes the shorthand as "<ratio> / 1"; the pinned value is
    // the DNI card ratio 1.586.
    expect(root.style.aspectRatio).toBe('1.586 / 1')
  })
})