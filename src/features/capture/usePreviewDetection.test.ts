import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { createPreviewDetection } from './usePreviewDetection'
import type { Quad } from '../../models/types'

const fake = vi.hoisted(() => ({
  scanImpl: async (_source: unknown) => null as unknown,
  scanCalls: 0,
  lastScanSource: null as unknown,
  lastScanOptions: null as unknown,
  canvases: [] as unknown[],
  drawImages: [] as unknown[][],
}))

vi.mock('scanic', () => {
  class Scanner {
    constructor(_opts?: unknown) {}
    async initialize() {}
    async scan(source: unknown, options?: unknown) {
      fake.scanCalls++
      fake.lastScanSource = source
      fake.lastScanOptions = options
      return fake.scanImpl(source)
    }
  }
  return { Scanner }
})

// Guide in video pixels for the 640x480 test video.
const GUIDE = { x: 38, y: 62, w: 563, h: 355 }

// Full-frame quad (what detectedQuad must expose after offsetting).
const GOOD: Quad = [
  { x: 80, y: 88.75 },
  { x: 560, y: 88.75 },
  { x: 560, y: 391.25 },
  { x: 80, y: 391.25 },
]

// Scanic scans the crop, so it reports corners relative to the guide origin.
function goodResult() {
  const rel = (p: { x: number; y: number }) => ({ x: p.x - GUIDE.x, y: p.y - GUIDE.y })
  return {
    success: true,
    confidence: 0.9,
    corners: {
      topLeft: rel(GOOD[0]),
      topRight: rel(GOOD[1]),
      bottomRight: rel(GOOD[2]),
      bottomLeft: rel(GOOD[3]),
    },
  }
}

function fakeCropCanvas() {
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      drawImage: (...args: unknown[]) => {
        fake.drawImages.push(args)
      },
    }),
  }
  fake.canvases.push(canvas)
  return canvas as unknown as HTMLCanvasElement
}

function previewOpts(over: Record<string, unknown> = {}) {
  return {
    getVideoRef: () => makeVideo(),
    getGuideRect: () => GUIDE,
    createCropCanvas: fakeCropCanvas,
    isActive: () => true,
    onAutoCapture: vi.fn(),
    ...over,
  }
}

function makeVideo() {
  return {
    readyState: 4,
    videoWidth: 640,
    videoHeight: 480,
  } as unknown as HTMLVideoElement
}

beforeEach(() => {
  vi.useFakeTimers()
  fake.scanCalls = 0
  fake.lastScanSource = null
  fake.lastScanOptions = null
  fake.canvases = []
  fake.drawImages = []
  fake.scanImpl = async () => goodResult()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('createPreviewDetection', () => {
  it('auto-captures after three consecutive good frames', async () => {
    const onAutoCapture = vi.fn()
    const preview = createPreviewDetection(previewOpts({ onAutoCapture }))
    preview.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(onAutoCapture).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(250)
    expect(onAutoCapture).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(250)
    expect(onAutoCapture).toHaveBeenCalledTimes(1)
    // The triggering shape is handed over in clipped-bitmap (crop) coords,
    // so the detect step can seed it without re-detecting.
    const cropRelative = GOOD.map((p) => ({ x: p.x - GUIDE.x, y: p.y - GUIDE.y }))
    expect(onAutoCapture).toHaveBeenCalledWith(cropRelative)
    preview.stop()
  })

  it('exposes the detected quad and ready state', async () => {
    const preview = createPreviewDetection(previewOpts())
    preview.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(preview.detectedQuad()).toEqual(GOOD)
    expect(preview.ready()).toBe(true)
    preview.stop()
  })

  it('scans only the guide crop, not the full video', async () => {
    const preview = createPreviewDetection(previewOpts())
    preview.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(fake.scanCalls).toBe(1)
    expect(fake.lastScanSource).toBe(fake.canvases[0])
    expect(fake.lastScanSource).not.toBeUndefined()
    const canvas = fake.canvases[0] as unknown as { width: number; height: number }
    expect(canvas.width).toBe(GUIDE.w)
    expect(canvas.height).toBe(GUIDE.h)
    expect(fake.drawImages).toHaveLength(1)
    expect(fake.drawImages[0]).toEqual(
      expect.arrayContaining([GUIDE.x, GUIDE.y, GUIDE.w, GUIDE.h, 0, 0, GUIDE.w, GUIDE.h]),
    )
    preview.stop()
  })

  it('passes low Canny thresholds and DNI geometry limits to the detector', async () => {
    // Adaptive thresholds track the busy card interior and miss the faint
    // border; fixed low thresholds plus strict geometry keep interior
    // rectangles from winning over the card outline.
    const preview = createPreviewDetection(previewOpts())
    preview.start()
    await vi.advanceTimersByTimeAsync(0)
    const options = fake.lastScanOptions as Record<string, unknown>
    expect(options.lowThreshold).toBe(15)
    expect(options.highThreshold).toBe(45)
    expect(options.maxDocumentAspectRatio).toBe(2.2)
    expect(options.minDocumentCoverageRatio).toBe(0.1)
    expect(options.minRightAngleScore).toBe(0.6)
    expect(options.minOppositeSideConsistency).toBe(0.6)
    preview.stop()
  })

  it('does not scan when no guide rect is available', async () => {
    const preview = createPreviewDetection(previewOpts({ getGuideRect: () => null }))
    preview.start()
    await vi.advanceTimersByTimeAsync(600)
    expect(fake.scanCalls).toBe(0)
    preview.stop()
  })

  it('a bad frame resets the stability count', async () => {
    let calls = 0
    fake.scanImpl = async () => (++calls === 2 ? { success: false, confidence: 0, corners: null } : goodResult())
    const onAutoCapture = vi.fn()
    const preview = createPreviewDetection(previewOpts({ onAutoCapture }))
    preview.start()
    await vi.advanceTimersByTimeAsync(0) // good
    await vi.advanceTimersByTimeAsync(250) // bad frame resets the count
    await vi.advanceTimersByTimeAsync(250) // good
    await vi.advanceTimersByTimeAsync(250) // second consecutive good
    expect(onAutoCapture).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(250) // third consecutive good fires
    expect(onAutoCapture).toHaveBeenCalledTimes(1)
    preview.stop()
  })

  it('does not scan while inactive', async () => {
    const preview = createPreviewDetection(previewOpts({ isActive: () => false }))
    preview.start()
    await vi.advanceTimersByTimeAsync(600)
    expect(fake.scanCalls).toBe(0)
    preview.stop()
  })

  it('stop clears the timer and state', async () => {
    const preview = createPreviewDetection(previewOpts())
    preview.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(preview.detectedQuad()).not.toBeNull()
    preview.stop()
    expect(preview.detectedQuad()).toBeNull()
    expect(preview.ready()).toBe(false)
    const callsAfterStop = fake.scanCalls
    await vi.advanceTimersByTimeAsync(1000)
    expect(fake.scanCalls).toBe(callsAfterStop)
  })

  it('accepts detections just above the preview confidence floor', async () => {
    fake.scanImpl = async () => ({ ...goodResult(), confidence: 0.6 })
    const onAutoCapture = vi.fn()
    const preview = createPreviewDetection(previewOpts({ onAutoCapture }))
    preview.start()
    await vi.advanceTimersByTimeAsync(500) // three ticks at 250 ms
    expect(onAutoCapture).toHaveBeenCalledTimes(1)
    preview.stop()
  })

  it('detections below the preview confidence floor never fire', async () => {
    fake.scanImpl = async () => ({ ...goodResult(), confidence: 0.5 })
    const onAutoCapture = vi.fn()
    const preview = createPreviewDetection(previewOpts({ onAutoCapture }))
    preview.start()
    await vi.advanceTimersByTimeAsync(1000)
    expect(onAutoCapture).not.toHaveBeenCalled()
    expect(preview.ready()).toBe(false)
    preview.stop()
  })

  it('low-confidence detections are not treated as ready', async () => {
    fake.scanImpl = async () => ({ ...goodResult(), confidence: 0.2 })
    const onAutoCapture = vi.fn()
    const preview = createPreviewDetection(previewOpts({ onAutoCapture }))
    preview.start()
    await vi.advanceTimersByTimeAsync(600)
    expect(onAutoCapture).not.toHaveBeenCalled()
    expect(preview.ready()).toBe(false)
    preview.stop()
  })
})
