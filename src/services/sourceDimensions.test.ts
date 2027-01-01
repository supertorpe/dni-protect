import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeRecordingCtx } from '../test/canvasRecording'
import { cropDocument } from './warpPerspective'
import { rotate90Cw } from './ocr/rotate'

// F-14 safety net: both services probe CanvasImageSource dimensions the same
// way (videoWidth/naturalWidth/width). These tests pin the probe behaviour
// through each service's public entry point, so extracting the shared helper
// cannot change what either service sees.

const SQUARE_QUAD = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 50 },
  { x: 0, y: 50 },
] as const

/** Recording ctx plus a getImageData so the pure warp math can run. */
function stubCanvasContext(): void {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
    const rec = makeRecordingCtx() as ReturnType<typeof makeRecordingCtx> & {
      getImageData?: unknown
      putImageData?: unknown
    }
    rec.getImageData = (_x: number, _y: number, w: number, h: number) => ({
      width: w,
      height: h,
      data: new Uint8ClampedArray(w * h * 4),
      colorSpace: 'srgb',
    })
    rec.putImageData = () => {}
    return rec as unknown as CanvasRenderingContext2D
  })
}

/** Collect every canvas element created during the test. */
function trackCanvases(): HTMLCanvasElement[] {
  const canvases: HTMLCanvasElement[] = []
  const origCreate = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
    const el = origCreate(tag)
    if (tag === 'canvas') canvases.push(el as HTMLCanvasElement)
    return el
  })
  return canvases
}

beforeEach(() => {
  stubCanvasContext()
  // jsdom does not implement ImageData; the warp math only needs the shape.
  vi.stubGlobal(
    'ImageData',
    class {
      width = 0
      height = 0
      data: Uint8ClampedArray
      constructor(w: number, h: number) {
        this.width = w
        this.height = h
        this.data = new Uint8ClampedArray(w * h * 4)
      }
    },
  )
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('cropDocument source dimensions', () => {
  it('sizes the source canvas from videoWidth/videoHeight for video sources', async () => {
    const canvases = trackCanvases()
    const videoSource = { videoWidth: 640, videoHeight: 480 } as unknown as CanvasImageSource
    await cropDocument(videoSource, [...SQUARE_QUAD])

    // The first canvas created is the source rasterisation target.
    expect(canvases[0].width).toBe(640)
    expect(canvases[0].height).toBe(480)
  })

  it('sizes the source canvas from width/height for canvas-like sources', async () => {
    const canvases = trackCanvases()
    const canvasSource = { width: 300, height: 200 } as unknown as CanvasImageSource
    await cropDocument(canvasSource, [...SQUARE_QUAD])

    expect(canvases[0].width).toBe(300)
    expect(canvases[0].height).toBe(200)
  })
})

describe('rotate90Cw source dimensions', () => {
  function stubOffscreenCanvas(): void {
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        width = 0
        height = 0
        constructor(w: number, h: number) {
          this.width = w
          this.height = h
        }
        getContext() {
          return { translate() {}, rotate() {}, drawImage() {} }
        }
      },
    )
  }

  it('swaps videoWidth/videoHeight for the rotated dimensions', () => {
    stubOffscreenCanvas()
    const videoSource = { videoWidth: 640, videoHeight: 480 } as unknown as CanvasImageSource
    const result = rotate90Cw(videoSource)
    expect(result.width).toBe(480)
    expect(result.height).toBe(640)
  })

  it('prefers videoWidth over width/height when both are present', () => {
    stubOffscreenCanvas()
    const mixed = {
      videoWidth: 640,
      videoHeight: 480,
      width: 100,
      height: 80,
    } as unknown as CanvasImageSource
    const result = rotate90Cw(mixed)
    expect(result.width).toBe(480)
    expect(result.height).toBe(640)
  })

  it('falls back to width/height for canvas-like sources', () => {
    stubOffscreenCanvas()
    const canvasSource = { width: 300, height: 200 } as unknown as CanvasImageSource
    const result = rotate90Cw(canvasSource)
    expect(result.width).toBe(200)
    expect(result.height).toBe(300)
  })
})