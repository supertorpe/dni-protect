import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Quad, CropResult, DetectedField, RedactionBar } from '../models/types'
import { DEFAULT_WATERMARK } from './constants'
import { defaultBarsForSide } from './defaults'

// Mock the heavy services so applyDetection can run in jsdom.
vi.mock('../services/document-detection.service', () => ({
  detectDocument: vi.fn(),
}))
vi.mock('../services/ocr/ocr.service', () => {
  // Mirror the real module's typed termination marker so the consumer's
  // instanceof check (F-26) works against the mocked module.
  class OcrTerminatedError extends Error {
    constructor() {
      super('OCR terminated')
      this.name = 'OcrTerminatedError'
    }
  }
  return {
    runOcr: vi.fn().mockResolvedValue({ fields: [], mrz: null, pass: 'normal', durationMs: 1 }),
    terminateOcr: vi.fn(),
    cancelOcr: vi.fn(),
    OcrTerminatedError,
  }
})
// cropDocument needs a real 2D canvas (absent in jsdom); it is unit-tested
// separately in warpPerspective.test.ts. Mock only cropDocument, keep the
// pure geometry helpers (findHomography/applyHomography) real.
vi.mock('../services/warpPerspective', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/warpPerspective')>()
  return {
    ...actual,
    cropDocument: vi.fn(async (_source: unknown, quad: Quad) => {
      const xs = quad.map((p) => p.x)
      const ys = quad.map((p) => p.y)
      const width = Math.round(Math.max(...xs) - Math.min(...xs))
      const height = Math.round(Math.max(...ys) - Math.min(...ys))
      return {
        canvas: { width, height } as HTMLCanvasElement,
        quad,
        width,
        height,
      }
    }),
  }
})

import { detectDocument } from '../services/document-detection.service'
import { cropDocument } from '../services/warpPerspective'
import { runOcr, terminateOcr, OcrTerminatedError } from '../services/ocr/ocr.service'
import { setLocale } from '../i18n'
import { loadSettings, SETTINGS_KEY } from './settings'
import {
  useEditorState,
  seedEditorState,
  applyDetection,
  applyAutoCaptureDetection,
  mapBoxToCorrected,
  acceptSuggestion,
  confirmManualCorners,
  setHighAccuracy,
} from './editor-state'
// Namespace import so tests can reference not-yet-existing exports
// (cancelPendingDetection, F-17) without breaking module resolution:
// a missing named import would fail the whole file at import time.
import * as editorStateApi from './editor-state'

const FULL_IMAGE_QUAD: Quad = [
  { x: 0, y: 0 },
  { x: 1000, y: 0 },
  { x: 1000, y: 600 },
  { x: 0, y: 600 },
]

function fakeCrop(width: number, height: number, quad: Quad): CropResult {
  const canvas = { width, height } as HTMLCanvasElement
  return { canvas, quad, width, height }
}

afterEach(() => {
  editorStateApi.wizardReset()
  vi.clearAllMocks()
})

describe('mapBoxToCorrected', () => {
  it('maps source-quad corners onto the corrected rect corners', () => {
    // A sub-rectangle of a 1000x600 photo, corrected to 800x500.
    const quad: Quad = [
      { x: 100, y: 50 },
      { x: 900, y: 50 },
      { x: 900, y: 550 },
      { x: 100, y: 550 },
    ]
    const crop = fakeCrop(800, 500, quad)

    const box = (x: number, y: number): Quad => [
      { x, y },
      { x, y },
      { x, y },
      { x, y },
    ]
    const tl = mapBoxToCorrected(box(100, 50), crop)[0]
    const br = mapBoxToCorrected(box(900, 550), crop)[0]
    const center = mapBoxToCorrected(box(500, 300), crop)[0]

    expect(tl.x).toBeCloseTo(0, 5)
    expect(tl.y).toBeCloseTo(0, 5)
    expect(br.x).toBeCloseTo(800, 5)
    expect(br.y).toBeCloseTo(500, 5)
    expect(center.x).toBeCloseTo(400, 5)
    expect(center.y).toBeCloseTo(250, 5)
  })

  it('is the identity when the quad covers the whole image', () => {
    const crop = fakeCrop(1000, 600, FULL_IMAGE_QUAD)
    const mapped = mapBoxToCorrected(
      [
        { x: 250, y: 150 },
        { x: 750, y: 150 },
        { x: 750, y: 450 },
        { x: 250, y: 450 },
      ],
      crop,
    )
    expect(mapped[0].x).toBeCloseTo(250, 5)
    expect(mapped[0].y).toBeCloseTo(150, 5)
    expect(mapped[1].x).toBeCloseTo(750, 5)
    expect(mapped[1].y).toBeCloseTo(150, 5)
    expect(mapped[2].y).toBeCloseTo(450, 5)
    expect(mapped[3].x).toBeCloseTo(250, 5)
  })
})

describe('acceptSuggestion', () => {
  it('normalizes the mapped box by the corrected canvas dimensions', async () => {
    const state = useEditorState()
    seedEditorState({ side: 'front' })
    seedEditorState({ corrected: { front: fakeCrop(800, 500, FULL_IMAGE_QUAD), back: null } })

    acceptSuggestion({
      id: 's1',
      label: '99999999R',
      // Box already in corrected-canvas pixel space (mapped at creation).
      box: [
        { x: 100, y: 50 },
        { x: 300, y: 50 },
        { x: 300, y: 100 },
        { x: 100, y: 100 },
      ],
      text: '99999999R',
      confidence: 0.99,
      side: 'front',
      pass: 'normal',
    })

    const bars = state.bars().front
    expect(bars.length).toBe(1)
    expect(bars[0].x).toBeCloseTo(100 / 800, 5)
    expect(bars[0].y).toBeCloseTo(50 / 500, 5)
    expect(bars[0].w).toBeCloseTo(200 / 800, 5)
    expect(bars[0].h).toBeCloseTo(50 / 500, 5)
    expect(bars[0].source).toBe('ocr')
  })
})

describe('applyDetection', () => {
  it('parks the bitmap for manual corner adjustment when detection fails', async () => {
    vi.mocked(detectDocument).mockResolvedValue({
      status: 'not-found',
      corners: null,
      confidence: 0,
      width: 1000,
      height: 600,
    })

    const bitmap = { width: 1000, height: 600, close() {} } as unknown as ImageBitmap
    const state = useEditorState()
    seedEditorState({ side: 'front' })

    await applyDetection(bitmap)

    // Detection failure → corner-adjust UI (spec §10), not an automatic
    // identity crop: the user decides how to proceed.
    expect(state.cornerPending()).toBe(bitmap)
    expect(state.corrected().front).toBeNull()
  })

  it('parks the bitmap for manual adjustment when confidence is below the threshold', async () => {
    vi.mocked(detectDocument).mockResolvedValue({
      status: 'detected',
      corners: FULL_IMAGE_QUAD,
      confidence: 0.45,
      width: 1000,
      height: 600,
    })

    const bitmap = { width: 1000, height: 600, close() {} } as unknown as ImageBitmap
    const state = useEditorState()
    seedEditorState({ side: 'front' })

    await applyDetection(bitmap)

    // POC evidence: the classical Canny fallback produced a twisted quad at
    // conf ≈0.45 — below-threshold detections must not auto-crop.
    expect(state.cornerPending()).toBe(bitmap)
  })

  it('seeds the corner editor with the detected quad when detection succeeds', async () => {
    vi.mocked(detectDocument).mockResolvedValue({
      status: 'detected',
      corners: FULL_IMAGE_QUAD,
      confidence: 0.9,
      width: 1000,
      height: 600,
    })

    const bitmap = { width: 1000, height: 600, close() {} } as unknown as ImageBitmap
    const state = useEditorState()
    seedEditorState({ side: 'front' })

    await applyDetection(bitmap)

    // Wizard semantics (spec §6): a trusted detection seeds the corner
    // editor — the detect step stays visible and the user confirms. No
    // auto-commit: cornerPending holds the bitmap for the corner editor.
    expect(state.cornerPending()).toBe(bitmap)
    expect(state.detectedCorners()).toEqual({
      topLeft: FULL_IMAGE_QUAD[0],
      topRight: FULL_IMAGE_QUAD[1],
      bottomRight: FULL_IMAGE_QUAD[2],
      bottomLeft: FULL_IMAGE_QUAD[3],
    })
    expect(state.corrected().front).toBeNull()
  })

  it('reports a detection error and stays in edit', async () => {
    vi.mocked(detectDocument).mockRejectedValue(new Error('boom'))

    const bitmap = { width: 1000, height: 600, close() {} } as unknown as ImageBitmap
    const state = useEditorState()
    seedEditorState({ side: 'front' })

    await applyDetection(bitmap)

    // Non-fatal: error banner, manual editing still available (spec §3).
    expect(state.error()).toBe('error.detectionFailed')
  })
})

describe('applyAutoCaptureDetection', () => {
  const ML_QUAD: Quad = [
    { x: 120, y: 90 },
    { x: 880, y: 90 },
    { x: 880, y: 510 },
    { x: 120, y: 510 },
  ]
  const PREVIEW_QUAD: Quad = [
    { x: 100, y: 80 },
    { x: 900, y: 80 },
    { x: 900, y: 520 },
    { x: 100, y: 520 },
  ]

  function autoBitmap() {
    return { width: 1000, height: 600, close() {} } as unknown as ImageBitmap
  }

  it('seeds the corner editor from ML detection on the captured still', async () => {
    vi.mocked(detectDocument).mockResolvedValue({
      status: 'detected',
      corners: ML_QUAD,
      confidence: 0.95,
      width: 1000,
      height: 600,
    })
    const bitmap = autoBitmap()
    const state = useEditorState()
    seedEditorState({ side: 'front' })

    await applyAutoCaptureDetection(bitmap, PREVIEW_QUAD)

    expect(detectDocument).toHaveBeenCalledWith(bitmap)
    expect(state.cornerPending()).toBe(bitmap)
    expect(state.detectedCorners()).toEqual({
      topLeft: ML_QUAD[0],
      topRight: ML_QUAD[1],
      bottomRight: ML_QUAD[2],
      bottomLeft: ML_QUAD[3],
    })
    expect(state.processing()).toBe(false)
  })

  it('falls back to the preview quad when ML detection finds nothing', async () => {
    vi.mocked(detectDocument).mockResolvedValue({
      status: 'not-found',
      corners: null,
      confidence: 0,
      width: 1000,
      height: 600,
    })
    const bitmap = autoBitmap()
    const state = useEditorState()
    seedEditorState({ side: 'front' })

    await applyAutoCaptureDetection(bitmap, PREVIEW_QUAD)

    expect(state.detectedCorners()).toEqual({
      topLeft: PREVIEW_QUAD[0],
      topRight: PREVIEW_QUAD[1],
      bottomRight: PREVIEW_QUAD[2],
      bottomLeft: PREVIEW_QUAD[3],
    })
  })

  it('falls back to the preview quad when the detection worker fails', async () => {
    vi.mocked(detectDocument).mockRejectedValue(new Error('boom'))
    const bitmap = autoBitmap()
    const state = useEditorState()
    seedEditorState({ side: 'front' })

    await applyAutoCaptureDetection(bitmap, PREVIEW_QUAD)

    expect(state.detectedCorners()).toEqual({
      topLeft: PREVIEW_QUAD[0],
      topRight: PREVIEW_QUAD[1],
      bottomRight: PREVIEW_QUAD[2],
      bottomLeft: PREVIEW_QUAD[3],
    })
    expect(state.error()).toBeNull()
  })

  it('does not seed a preview quad hugging the clip edges (crop-boundary artifact)', async () => {
    vi.mocked(detectDocument).mockResolvedValue({
      status: 'not-found',
      corners: null,
      confidence: 0,
      width: 1000,
      height: 600,
    })
    const bitmap = autoBitmap()
    const state = useEditorState()
    seedEditorState({ side: 'front' })

    // Exactly the shape the classical preview returns when the card fills
    // the guide: the crop rectangle itself. Trusting it would seed the
    // editor with the clip boundary, not the card.
    await applyAutoCaptureDetection(bitmap, FULL_IMAGE_QUAD)

    expect(state.cornerPending()).toBe(bitmap)
    expect(state.detectedCorners()).toBeNull()
  })
})

describe('corner adjustment flow', () => {
  function pendingBitmap(): ImageBitmap {
    return { width: 1000, height: 600, close() {} } as unknown as ImageBitmap
  }

  it('confirmManualCorners crops with the adjusted corners', async () => {
    const state = useEditorState()
    seedEditorState({ side: 'front' })
    seedEditorState({ cornerPending: pendingBitmap() })

    const corners = {
      topLeft: { x: 100, y: 80 },
      topRight: { x: 900, y: 120 },
      bottomRight: { x: 880, y: 560 },
      bottomLeft: { x: 120, y: 520 },
    }
    await confirmManualCorners(corners)

    expect(state.cornerPending()).toBeNull()
    expect(state.corrected().front).not.toBeNull()
  })

  it('stores the confirmed corners so Back from obfuscate restores the same rectangle', async () => {
    const state = useEditorState()
    seedEditorState({ side: 'front' })
    seedEditorState({ wizard: { side: 'front', step: 'detect', frontDone: false, backDone: false, frontOnly: false, editFromFinal: false } })
    seedEditorState({ cornerPending: pendingBitmap() })

    const corners = {
      topLeft: { x: 100, y: 80 },
      topRight: { x: 900, y: 120 },
      bottomRight: { x: 880, y: 560 },
      bottomLeft: { x: 120, y: 520 },
    }
    await confirmManualCorners(corners)

    expect(state.wizard().step).toBe('obfuscate')
    expect(state.lastConfirmedCorners().front).toEqual(corners)

    state.wizardBack()

    expect(state.wizard().step).toBe('detect')
    // Back discards the pending photo/detection seed, but the rectangle the
    // user confirmed must survive so the detect step re-seeds from it.
    expect(state.detectedCorners()).toBeNull()
    expect(state.lastConfirmedCorners().front).toEqual(corners)
  })

  it('a fresh detection clears the stored corners for the side', async () => {
    vi.mocked(detectDocument).mockResolvedValue({
      status: 'not-found',
      corners: null,
      confidence: 0,
      width: 1000,
      height: 600,
    })
    const state = useEditorState()
    seedEditorState({ side: 'front' })
    seedEditorState({ cornerPending: pendingBitmap() })
    const corners = {
      topLeft: { x: 100, y: 80 },
      topRight: { x: 900, y: 120 },
      bottomRight: { x: 880, y: 560 },
      bottomLeft: { x: 120, y: 520 },
    }
    await confirmManualCorners(corners)
    expect(state.lastConfirmedCorners().front).toEqual(corners)

    // A new capture of the same side must not inherit the old photo's quad.
    const fresh = pendingBitmap()
    await applyDetection(fresh)

    expect(state.lastConfirmedCorners().front).toBeNull()
    expect(state.cornerPending()).toBe(fresh)
  })

  it('holds the pending bitmap while the manual crop is in flight', async () => {
    const state = useEditorState()
    seedEditorState({ side: 'front' })
    seedEditorState({ wizard: { side: 'front', step: 'detect', frontDone: false, backDone: false, frontOnly: false, editFromFinal: false } })
    const bitmap = pendingBitmap()
    seedEditorState({ cornerPending: bitmap })

    let resolveCrop!: (crop: CropResult) => void
    vi.mocked(cropDocument).mockImplementationOnce(
      () => new Promise<CropResult>((resolve) => { resolveCrop = resolve }),
    )

    const pending = confirmManualCorners({
      topLeft: { x: 0, y: 0 },
      topRight: { x: 1000, y: 0 },
      bottomRight: { x: 1000, y: 600 },
      bottomLeft: { x: 0, y: 600 },
    })

    // The crop is async: the corner screen must stay mounted (detect step,
    // bitmap pending) until it resolves. Nulling cornerPending earlier
    // re-renders CornerAdjust with a null image (scanic throws "No image
    // provided") and trips DetectScreen's no-pending-bitmap guard.
    expect(state.cornerPending()).toBe(bitmap)
    expect(state.wizard().step).toBe('detect')

    resolveCrop(fakeCrop(1000, 600, FULL_IMAGE_QUAD))
    await pending

    expect(state.cornerPending()).toBeNull()
    expect(state.wizard().step).toBe('obfuscate')
    expect(state.corrected().front).not.toBeNull()
  })

  it('keeps the pending bitmap until the redetect crop commits', async () => {
    // Wizard semantics: a trusted detection no longer crops — it seeds the
    // corner editor and stays on detect. The "redetect crop" flow now runs
    // through confirmManualCorners (covered by its own test).
    vi.mocked(detectDocument).mockResolvedValue({
      status: 'detected',
      corners: FULL_IMAGE_QUAD,
      confidence: 0.9,
      width: 1000,
      height: 600,
    })

    const state = useEditorState()
    seedEditorState({ side: 'front' })
    seedEditorState({ wizard: { side: 'front', step: 'detect', frontDone: false, backDone: false, frontOnly: false, editFromFinal: false } })
    const bitmap = pendingBitmap()
    seedEditorState({ cornerPending: bitmap })

    await applyDetection(bitmap)

    expect(state.cornerPending()).toBe(bitmap)
    expect(state.wizard().step).toBe('detect')
    expect(state.detectedCorners()).toEqual({
      topLeft: FULL_IMAGE_QUAD[0],
      topRight: FULL_IMAGE_QUAD[1],
      bottomRight: FULL_IMAGE_QUAD[2],
      bottomLeft: FULL_IMAGE_QUAD[3],
    })
  })
})

describe('setHighAccuracy', () => {
  it('re-runs OCR for the edited side so the new model tier takes effect', async () => {
    const state = useEditorState()
    seedEditorState({ side: 'front' })
    seedEditorState({ sources: { front: { width: 1000, height: 600, close() {} } as unknown as ImageBitmap, back: null } })
    seedEditorState({ corrected: { front: fakeCrop(800, 500, FULL_IMAGE_QUAD), back: null } })

    setHighAccuracy(true)

    expect(state.settings().highAccuracy).toBe(true)
    expect(terminateOcr).toHaveBeenCalled()
    // The engine is model-tier-bound: the toggle must re-run OCR, not just
    // dispose the engine (plan Task 11 step 8).
    expect(runOcr).toHaveBeenCalledTimes(1)
    expect(runOcr).toHaveBeenCalledWith(
      expect.anything(),
      'front',
      expect.objectContaining({ highAccuracy: true }),
    )
  })

  it('does not re-run OCR for a side with no committed crop', async () => {
    seedEditorState({ side: 'front' })

    setHighAccuracy(true)

    expect(terminateOcr).toHaveBeenCalled()
    expect(runOcr).not.toHaveBeenCalled()
  })
})
describe('bw toggle (per side)', () => {
  it('defaults on for both sides and toggles per side', () => {
    const state = useEditorState()
    editorStateApi.wizardReset()
    expect(state.bw()).toEqual({ front: true, back: true })
    seedEditorState({ bw: { ...state.bw(), front: false } })
    expect(state.bw()).toEqual({ front: false, back: true })
  })

  it('reset restores the default', () => {
    const state = useEditorState()
    seedEditorState({ bw: { front: false, back: false } })
    editorStateApi.wizardReset()
    expect(state.bw()).toEqual({ front: true, back: true })
  })
})

describe('OCR background run (via confirmManualCorners)', () => {
  function detectedBitmap(): ImageBitmap {
    return { width: 1000, height: 600, close() {} } as unknown as ImageBitmap
  }

  // OCR kicks off when a side is finalized (confirmManualCorners
  // under wizard semantics), not when detection succeeds.
  async function finalizePendingFront(): Promise<void> {
    seedEditorState({ side: 'front' })
    seedEditorState({ wizard: { side: 'front', step: 'detect', frontDone: false, backDone: false, frontOnly: false, editFromFinal: false } })
    seedEditorState({ cornerPending: detectedBitmap() })
    await confirmManualCorners({
      topLeft: { x: 0, y: 0 },
      topRight: { x: 1000, y: 0 },
      bottomRight: { x: 1000, y: 600 },
      bottomLeft: { x: 0, y: 600 },
    })
  }

  it('creates OCR bars only for EMISIÓN, VALIDEZ and NUM SOPORTE values on the front', async () => {
    // Default slots on the 1000x600 identity crop: EMISIÓN x399 y375
    // w176 h30, VALIDEZ x597 y375 w177 h30, NUM SOPORTE x400 y436 w164 h28.
    const field = (
      id: string,
      text: string,
      x0: number,
      y0: number,
      x1: number,
      y1: number,
    ): DetectedField => ({
      id,
      label: text,
      box: [
        { x: x0, y: y0 },
        { x: x1, y: y0 },
        { x: x1, y: y1 },
        { x: x0, y: y1 },
      ],
      text,
      confidence: 0.9,
      side: 'front' as const,
      pass: 'normal' as const,
    })
    vi.mocked(runOcr).mockResolvedValueOnce({
      fields: [
        field('dni', '99999999R', 100, 50, 300, 100), // not a target slot
        field('birth', '01 01 1980', 100, 200, 300, 230), // not a target slot
        field('emision', '02 06 2021', 410, 380, 570, 405),
        field('validez', '02 06 2031', 610, 380, 760, 405),
        field('soporte', 'CAA000000', 410, 440, 560, 462),
      ],
      mrz: null,
      pass: 'normal',
      durationMs: 1,
    })

    await finalizePendingFront()

    // runOcrForSide is fire-and-forget; wait for its commit.
    await vi.waitFor(() => {
      expect(useEditorState().bars().front).toHaveLength(3)
      expect(useEditorState().bars().front.every((b) => b.source === 'ocr')).toBe(true)
    })
    const bars = useEditorState().bars().front
    expect(bars.map((b) => b.id)).not.toContain('default-front-emision')
    expect(bars.map((b) => b.id)).not.toContain('default-front-validez')
    expect(bars.map((b) => b.id)).not.toContain('default-front-soporte')
    // Accepted OCR bars are the union of the padded OCR box and the
    // slot, shifted up 0.008 at unchanged height — none sits inside
    // the ink, and the bottom moves up with the top.
    const expectContainsSlot = (bar: RedactionBar, slot: { x: number; y: number; w: number; h: number }) => {
      expect(bar.source).toBe('ocr')
      expect(bar.y).toBeLessThanOrEqual(slot.y)
      expect(bar.x).toBeLessThanOrEqual(slot.x)
      expect(bar.x + bar.w).toBeGreaterThanOrEqual(slot.x + slot.w)
      expect(bar.y + bar.h).toBeGreaterThanOrEqual(slot.y + slot.h - 0.008 - 1e-9)
    }
    expect(bars).toHaveLength(3)
    expectContainsSlot(bars[0], { x: 0.399, y: 0.625, w: 0.176, h: 0.05 })
    expectContainsSlot(bars[1], { x: 0.597, y: 0.625, w: 0.177, h: 0.05 })
    expectContainsSlot(bars[2], { x: 0.4, y: 0.727, w: 0.164, h: 0.047 })
    expect(useEditorState().suggestions().front).toEqual([])
  })

  it('replaces only the back EQUIPO bar from a rotated-pass OCR field, trimming the label', async () => {
    // EQUIPO slot on the 1000x600 identity crop: x 35, y 172, w 28,
    // h 154 (the value column, right of the label column x 18..31).
    // The rotated pass can return one box for the whole left strip
    // (label x 18..31 plus the numeric value x 39..60); the bar must
    // be trimmed to the slot's left edge so EQUIPO stays visible.
    seedEditorState({ side: 'back' })
    seedEditorState({ wizard: { side: 'back', step: 'detect', frontDone: true, backDone: false, frontOnly: false, editFromFinal: false } })
    seedEditorState({ cornerPending: detectedBitmap() })
    vi.mocked(runOcr).mockResolvedValueOnce({
      fields: [
        {
          id: 'equipo',
          label: '28391A6DK',
          box: [
            { x: 18, y: 175 },
            { x: 61, y: 175 },
            { x: 61, y: 323 },
            { x: 18, y: 323 },
          ],
          text: '28391A6DK',
          confidence: 0.99,
          side: 'back',
          pass: 'rotated',
        },
        {
          id: 'other',
          label: 'SOMEWHERE',
          box: [
            { x: 300, y: 300 },
            { x: 500, y: 300 },
            { x: 500, y: 330 },
            { x: 300, y: 330 },
          ],
          text: 'SOMEWHERE',
          confidence: 0.9,
          side: 'back',
          pass: 'normal',
        },
      ],
      mrz: null,
      pass: 'rotated',
      durationMs: 1,
    })

    await confirmManualCorners({
      topLeft: { x: 0, y: 0 },
      topRight: { x: 1000, y: 0 },
      bottomRight: { x: 1000, y: 600 },
      bottomLeft: { x: 0, y: 600 },
    })

    await vi.waitFor(() => {
      expect(useEditorState().bars().back).toHaveLength(1)
      expect(useEditorState().bars().back[0].source).toBe('ocr')
    })
    // Union of the padded OCR box and the slot: left pinned to the
    // slot (label stays visible), top/bottom/right reach whichever
    // of slot or padded OCR box extends furthest.
    const backBar = useEditorState().bars().back[0]
    expect(backBar.x).toBe(0.035)
    expect(backBar.y).toBeCloseTo(0.278, 5)
    expect(backBar.w).toBeCloseTo(61 / 1000 + 0.005 - 0.035, 5)
    expect(backBar.h).toBeCloseTo(323 / 600 + 0.005 - 0.286, 5) // union height, unchanged by the shift
  })

  it('replaces the default bar with the OCR box when the field overlaps a default slot', async () => {
    // EMISIÓN default on the 1000x600 identity crop: x 399, y 375, w 176, h 30.
    // The OCR box is the actual ink, shifted a few px from the hand-measured slot.
    vi.mocked(runOcr).mockResolvedValueOnce({
      fields: [
        {
          id: 'ocr-emision',
          label: '02 06 2021',
          box: [
            { x: 410, y: 380 },
            { x: 570, y: 380 },
            { x: 570, y: 405 },
            { x: 410, y: 405 },
          ],
          text: '02 06 2021',
          confidence: 0.95,
          side: 'front',
          pass: 'normal',
        },
      ],
      mrz: null,
      pass: 'normal',
      durationMs: 1,
    })

    await finalizePendingFront()

    await vi.waitFor(() => {
      expect(useEditorState().bars().front.some((b) => b.source === 'ocr')).toBe(true)
    })
    const bars = useEditorState().bars().front
    expect(bars).toHaveLength(3)
    expect(bars.map((b) => b.id)).not.toContain('default-front-emision')
    expect(bars.map((b) => b.id)).toContain('default-front-validez')
    expect(bars.map((b) => b.id)).toContain('default-front-soporte')
    const ocrBar = bars.find((b) => b.source === 'ocr')!
    // Union of the padded OCR box and the EMISIÓN slot (0.399/0.625,
    // 0.176×0.05): left reaches the slot, then the whole rect is
    // shifted up 0.008 at unchanged union height.
    expect(ocrBar.y).toBeCloseTo(0.617, 5)
    expect(ocrBar.x).toBeCloseTo(0.399, 5)
    expect(ocrBar.w).toBeCloseTo(0.176, 5)
    expect(ocrBar.h).toBeCloseTo(0.055, 5)
  })

  it('shows processing while background OCR runs after finalize', async () => {
    // F-30: finalizeSide fires OCR in the background; the busy state must
    // be visible for the run's duration and clear when it settles.
    let release!: (value: unknown) => void
    vi.mocked(runOcr).mockImplementationOnce(
      () => new Promise((resolve) => { release = resolve }) as never,
    )
    await finalizePendingFront()
    expect(useEditorState().ocrBusy()).toBe(true)
    release({ fields: [], mrz: null, pass: 'normal', durationMs: 1 })
    await vi.waitFor(() => {
      expect(useEditorState().ocrBusy()).toBe(false)
    })
  })

  it('exposes the OCR stage and progress while background OCR runs and clears them on settle (F-30)', async () => {
    let onProgress!: (stage: string, percent?: number) => void
    let release!: (value: unknown) => void
    vi.mocked(runOcr).mockImplementationOnce(
      (_bitmap, _side, opts) => {
        onProgress = opts?.onProgress as (stage: string, percent?: number) => void
        return new Promise((resolve) => { release = resolve }) as never
      },
    )
    await finalizePendingFront()
    onProgress('predict', 65)
    expect(useEditorState().ocrStage()).toBe('predict')
    expect(useEditorState().ocrProgress()).toBe(65)
    release({ fields: [], mrz: null, pass: 'normal', durationMs: 1 })
    await vi.waitFor(() => {
      expect(useEditorState().ocrStage()).toBeNull()
      expect(useEditorState().ocrProgress()).toBeNull()
    })
  })

  it('resets OCR bars to defaults when the side is finalized again', async () => {
    vi.mocked(runOcr).mockResolvedValueOnce({
      fields: [
        {
          id: 'ocr-emision',
          label: '02 06 2021',
          box: [
            { x: 410, y: 380 },
            { x: 570, y: 380 },
            { x: 570, y: 405 },
            { x: 410, y: 405 },
          ],
          text: '02 06 2021',
          confidence: 0.95,
          side: 'front',
          pass: 'normal',
        },
      ],
      mrz: null,
      pass: 'normal',
      durationMs: 1,
    })

    await finalizePendingFront()
    await vi.waitFor(() => {
      expect(useEditorState().bars().front.some((b) => b.source === 'ocr')).toBe(true)
    })

    // Re-finalizing replaces the photo, so the previous run's OCR bars
    // must not survive into the new capture.
    await finalizePendingFront()
    expect(useEditorState().suggestions().front).toEqual([])
    expect(useEditorState().bars().front).toEqual(defaultBarsForSide('front'))
  })

  it('drops a stale OCR run that resolves after a re-capture', async () => {
    let resolveFirst!: (value: unknown) => void
    const firstRun = new Promise((resolve) => {
      resolveFirst = resolve
    })
    vi.mocked(runOcr).mockImplementationOnce(() => firstRun as never)

    await finalizePendingFront()
    // Re-capture before the first run resolves: finalize clears suggestions
    // and starts a new run. The stale run must not append on top of it.
    await finalizePendingFront()
    await new Promise((r) => setTimeout(r, 0))

    resolveFirst({
      fields: [
        {
          id: 'stale-field',
          label: 'STALE',
          box: [
            { x: 100, y: 50 },
            { x: 300, y: 50 },
            { x: 300, y: 100 },
            { x: 100, y: 100 },
          ],
          text: 'STALE',
          confidence: 0.9,
          side: 'front',
          pass: 'normal',
        },
      ],
      mrz: null,
      pass: 'normal',
      durationMs: 1,
    })
    await new Promise((r) => setTimeout(r, 0))

    expect(useEditorState().suggestions().front).toEqual([])
    // The stale field must not become a bar on the new capture either.
    expect(useEditorState().bars().front).toEqual(defaultBarsForSide('front'))
  })

  it('applies only OCR fields at or above the 0.5 confidence floor', async () => {
    // Overlapping the EMISIÓN slot so the qualifying field has a slot to claim.
    const box: Quad = [
      { x: 410, y: 380 },
      { x: 570, y: 380 },
      { x: 570, y: 405 },
      { x: 410, y: 405 },
    ]
    vi.mocked(runOcr).mockResolvedValueOnce({
      fields: [
        {
          id: 'f-low',
          label: 'LOW',
          box,
          text: 'LOW',
          confidence: 0.49,
          side: 'front',
          pass: 'normal',
        },
        {
          id: 'f-high',
          label: 'HIGH',
          box,
          text: 'HIGH',
          confidence: 0.5,
          side: 'front',
          pass: 'normal',
        },
      ],
      mrz: null,
      pass: 'normal',
      durationMs: 1,
    })

    await finalizePendingFront()
    await new Promise((r) => setTimeout(r, 0))

    const state = useEditorState()
    // Exactly one OCR bar (the 0.5 field claims EMISIÓN); the 0.49 field
    // produces none and the other defaults stay.
    expect(state.bars().front.filter((b) => b.source === 'ocr')).toHaveLength(1)
    expect(state.bars().front).toHaveLength(3)
    expect(state.bars().front.map((b) => b.id)).not.toContain('default-front-emision')
    expect(state.suggestions().front).toEqual([])
  })

  it('surfaces the localized explanation when OCR fails', async () => {
    vi.mocked(runOcr).mockRejectedValueOnce(new Error('engine exploded'))

    await finalizePendingFront()
    await new Promise((r) => setTimeout(r, 0))

    // Spec §10: OCR failure reaches the user as an explanation (the key
    // exists in all four dictionaries), not as silence.
    expect(useEditorState().error()).toBe('editor.ocrFailed')
  })

  it('stays silent when OCR termination is the expected outcome', async () => {
    vi.mocked(runOcr).mockRejectedValueOnce(new OcrTerminatedError())
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    await finalizePendingFront()
    // Let the rejection propagate through runOcrForSide's catch.
    await new Promise((r) => setTimeout(r, 0))

    // A termination (high-accuracy toggle / reset) must not surface an error.
    expect(useEditorState().error()).toBeNull()
    expect(useEditorState().suggestions().front).toEqual([])
    expect(errorSpy).not.toHaveBeenCalled()
    errorSpy.mockRestore()
  })
})

describe('settings persistence', () => {
  beforeEach(() => {
    localStorage.removeItem(SETTINGS_KEY)
  })

  afterEach(() => {
    localStorage.removeItem(SETTINGS_KEY)
  })

  it('persists the highAccuracy flag on toggle', () => {
    setHighAccuracy(true)

    expect(loadSettings().highAccuracy).toBe(true)
  })

  it('persists a locale change immediately', () => {
    setLocale('ca')
    expect(loadSettings().locale).toBe('ca')
    // Restore the default for the rest of the file.
    setLocale('es')
  })

  it('keeps the persisted locale when another setting changes', () => {
    setLocale('ca')
    setHighAccuracy(true)

    // F-01: the locale choice must survive another settings write — no
    // stale snapshot gets spread back over it.
    expect(loadSettings().locale).toBe('ca')
    expect(useEditorState().settings().locale).toBe('ca')

    // Restore the defaults for the rest of the file.
    setHighAccuracy(false)
    setLocale('es')
  })
})

describe('applyDetection re-entrancy (F-03)', () => {
  function pendingBitmap(): ImageBitmap {
    return { width: 1000, height: 600, close() {} } as unknown as ImageBitmap
  }

  const NOT_FOUND = {
    status: 'not-found',
    corners: null,
    confidence: 0,
    width: 1000,
    height: 600,
  } as const

  it('ignores a second applyDetection while one is in flight', async () => {
    let resolveFirst!: (r: Awaited<ReturnType<typeof detectDocument>>) => void
    vi.mocked(detectDocument).mockImplementationOnce(
      () => new Promise((resolve) => { resolveFirst = resolve }),
    )
    vi.mocked(detectDocument).mockResolvedValue(NOT_FOUND)

    const state = useEditorState()
    seedEditorState({ side: 'front' })

    const first = applyDetection(pendingBitmap())
    const second = applyDetection(pendingBitmap())

    // Two overlapping runs each reached finalizeSide: suggestions with
    // colliding ids (`suggestion-${side}-${idx}`) and a spinner cleared by
    // the first finally while the second run was still in flight. The
    // second invocation must be a no-op while one is processing, exactly
    // like confirmManualCorners.
    expect(detectDocument).toHaveBeenCalledTimes(1)

    resolveFirst(NOT_FOUND)
    await Promise.all([first, second])

    expect(state.cornerPending()).not.toBeNull()
  })
})

describe('detection lifecycle cancellation (F-17)', () => {
  function pendingBitmap(): ImageBitmap {
    return { width: 1000, height: 600, close() {} } as unknown as ImageBitmap
  }

  const NOT_FOUND = {
    status: 'not-found',
    corners: null,
    confidence: 0,
    width: 1000,
    height: 600,
  } as const

  it('wizardReset() during an in-flight detection prevents the late commit', async () => {
    let resolveDetect!: (r: Awaited<ReturnType<typeof detectDocument>>) => void
    vi.mocked(detectDocument).mockImplementationOnce(
      () => new Promise((resolve) => { resolveDetect = resolve }),
    )

    const state = useEditorState()
    seedEditorState({ side: 'front' })

    const pending = applyDetection(pendingBitmap())
    await new Promise((r) => setTimeout(r, 0))

    // The user resets the session mid-detection.
    editorStateApi.wizardReset()
    resolveDetect(NOT_FOUND)
    await pending

    // The in-flight run must not pull the user back into the flow they
    // cancelled: no step override, no commit.
    expect(state.wizard().step).toBe('capture')
    expect(state.cornerPending()).toBeNull()
    expect(state.corrected().front).toBeNull()
  })

  it('cancelPendingDetection() stops an in-flight run from committing', async () => {
    const api = editorStateApi as unknown as {
      cancelPendingDetection?: () => void
    }
    expect(typeof api.cancelPendingDetection).toBe('function')

    let resolveDetect!: (r: Awaited<ReturnType<typeof detectDocument>>) => void
    vi.mocked(detectDocument).mockImplementationOnce(
      () => new Promise((resolve) => { resolveDetect = resolve }),
    )

    const state = useEditorState()
    seedEditorState({ side: 'front' })

    const pending = applyDetection(pendingBitmap())
    await new Promise((r) => setTimeout(r, 0))

    api.cancelPendingDetection?.()
    resolveDetect(NOT_FOUND)
    await pending

    // Cancellation clears the spinner and the late resolution is dropped.
    expect(state.wizard().step).toBe('capture')
    expect(state.cornerPending()).toBeNull()
    expect(state.processing()).toBe(false)
  })
})

describe('watermark box model (store actions)', () => {
  it('setWatermarkText patches only the text, leaving the box untouched', () => {
    const { watermark } = useEditorState()
    const box = { ...watermark().front }
    editorStateApi.setWatermarkText('front', 'KOPIA')
    const next = watermark().front
    expect(next.text).toBe('KOPIA')
    expect({ x: next.x, y: next.y, w: next.w, h: next.h, fontSize: next.fontSize }).toEqual({
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
      fontSize: box.fontSize,
    })
  })

  it('patchWatermark merges partial patches', () => {
    const { watermark } = useEditorState()
    editorStateApi.setWatermarkText('back', 'SECRETO')
    editorStateApi.patchWatermark('back', { x: 0.5, h: 0.1 })
    const next = watermark().back
    expect(next.text).toBe('SECRETO')
    expect(next.x).toBe(0.5)
    expect(next.h).toBe(0.1)
    expect(next.y).not.toBe(0.5) // untouched field keeps its default
  })

  it('bumpWatermarkFontSize steps and clamps at both bounds', () => {
    const { watermark } = useEditorState()
    const start = watermark().front.fontSize
    editorStateApi.bumpWatermarkFontSize('front', 1)
    expect(watermark().front.fontSize).toBeCloseTo(start + 0.01, 6)
    for (let i = 0; i < 50; i++) editorStateApi.bumpWatermarkFontSize('front', 1)
    expect(watermark().front.fontSize).toBeCloseTo(0.15, 6)
    for (let i = 0; i < 50; i++) editorStateApi.bumpWatermarkFontSize('front', -1)
    expect(watermark().front.fontSize).toBeCloseTo(0.02, 6)
  })

  it('front watermark edits mirror to the back by default', () => {
    const { watermark } = useEditorState()
    editorStateApi.setWatermarkText('front', 'USO EXCLUSIVO')
    expect(watermark().back.text).toBe('USO EXCLUSIVO')
    editorStateApi.patchWatermark('front', { x: 0.5, h: 0.1 })
    expect(watermark().back.x).toBe(0.5)
    expect(watermark().back.h).toBe(0.1)
    editorStateApi.bumpWatermarkFontSize('front', 1)
    expect(watermark().back.fontSize).toBe(watermark().front.fontSize)
  })

  it('editing the back watermark stops front edits mirroring into it', () => {
    const { watermark } = useEditorState()
    editorStateApi.setWatermarkText('front', 'USO EXCLUSIVO')
    expect(watermark().back.text).toBe('USO EXCLUSIVO')
    editorStateApi.setWatermarkText('back', 'OTRO TEXTO')
    editorStateApi.setWatermarkText('front', 'CAMBIADO')
    expect(watermark().front.text).toBe('CAMBIADO')
    expect(watermark().back.text).toBe('OTRO TEXTO')
    editorStateApi.patchWatermark('front', { x: 0.9 })
    expect(watermark().back.x).not.toBe(0.9)
  })

  it('editing the back first keeps it independent from later front edits', () => {
    const { watermark } = useEditorState()
    editorStateApi.setWatermarkText('back', 'RECESO')
    editorStateApi.setWatermarkText('front', 'USO EXCLUSIVO')
    expect(watermark().back.text).toBe('RECESO')
  })

  it('wizardReset() re-enables mirroring from the front watermark', () => {
    const { watermark } = useEditorState()
    editorStateApi.setWatermarkText('back', 'OTRO TEXTO')
    editorStateApi.wizardReset()
    editorStateApi.setWatermarkText('front', 'USO EXCLUSIVO')
    expect(watermark().back.text).toBe('USO EXCLUSIVO')
  })

  it('wizardReset() restores the default watermark boxes on both sides', () => {
    const { watermark } = useEditorState()
    editorStateApi.patchWatermark('front', { x: 0.9 })
    editorStateApi.patchWatermark('back', { x: 0.9 })
    editorStateApi.wizardReset()
    expect(watermark().front).toEqual(DEFAULT_WATERMARK)
    expect(watermark().back).toEqual(DEFAULT_WATERMARK)
  })
})

describe('wizard integration (Task 17)', () => {
  function pendingBitmap(): ImageBitmap {
    return { width: 1000, height: 600, close() {} } as unknown as ImageBitmap
  }

  async function commitFrontCrop(): Promise<void> {
    seedEditorState({ side: 'front' })
    seedEditorState({ wizard: { side: 'front', step: 'detect', frontDone: false, backDone: false, frontOnly: false, editFromFinal: false } })
    seedEditorState({ cornerPending: pendingBitmap() })
    await confirmManualCorners({
      topLeft: { x: 0, y: 0 },
      topRight: { x: 1000, y: 0 },
      bottomRight: { x: 1000, y: 600 },
      bottomLeft: { x: 0, y: 600 },
    })
  }

  it('starts at front-capture', () => {
    expect(useEditorState().wizard()).toEqual({
      side: 'front',
      step: 'capture',
      frontDone: false,
      backDone: false,
      frontOnly: false,
      editFromFinal: false,
    })
  })

  it('finalizeSide moves the wizard to obfuscate and marks the side done', async () => {
    await commitFrontCrop()
    const state = useEditorState()
    expect(state.wizard().step).toBe('obfuscate')
    expect(state.wizard().side).toBe('front')
    expect(state.wizard().frontDone).toBe(true)
    expect(state.wizard().backDone).toBe(false)
  })

  it('wizard next from front-obfuscate enters the back capture', () => {
    const state = useEditorState()
    seedEditorState({ wizard: {
      side: 'front',
      step: 'obfuscate',
      frontDone: true,
      backDone: false,
      frontOnly: false,
      editFromFinal: false,
    } })
    state.wizardGo()
    expect(state.wizard().side).toBe('back')
    expect(state.wizard().step).toBe('capture')
  })

  it('chooseFrontOnly jumps to final and sets frontOnly', () => {
    const state = useEditorState()
    seedEditorState({ wizard: {
      side: 'front',
      step: 'obfuscate',
      frontDone: true,
      backDone: false,
      frontOnly: false,
      editFromFinal: false,
    } })
    state.wizardChooseFrontOnly()
    expect(state.wizard().step).toBe('final')
    expect(state.wizard().frontOnly).toBe(true)
  })

  it('edit jump round-trip through the real state (Review Focus 1)', async () => {
    // Both sides done → final.
    const state = useEditorState()
    await commitFrontCrop()
    seedEditorState({ side: 'back' })
    seedEditorState({ wizard: { side: 'back', step: 'detect', frontDone: true, backDone: false, frontOnly: false, editFromFinal: false } })
    seedEditorState({ cornerPending: pendingBitmap() })
    await confirmManualCorners({
      topLeft: { x: 0, y: 0 },
      topRight: { x: 1000, y: 0 },
      bottomRight: { x: 1000, y: 600 },
      bottomLeft: { x: 0, y: 600 },
    })
    // finalizeSide already advanced the machine to b-obfuscate (done-flag
    // set first, so the machine advances); next from b-obfuscate → final.
    expect(state.wizard().step).toBe('obfuscate')
    expect(state.wizard().side).toBe('back')
    state.wizardGo()
    expect(state.wizard().step).toBe('final')

    // Jump into the back side's obfuscate and return via Back.
    state.wizardEditSideFromFinal('back')
    expect(state.wizard().step).toBe('obfuscate')
    expect(state.wizard().side).toBe('back')
    expect(state.wizard().editFromFinal).toBe(true)

    state.wizardBack()
    expect(state.wizard().step).toBe('final')
    expect(state.wizard().editFromFinal).toBe(false)
  })

  it('addBack from final re-enters the back capture and clears frontOnly', () => {
    const state = useEditorState()
    seedEditorState({ wizard: {
      side: 'front',
      step: 'final',
      frontDone: true,
      backDone: false,
      frontOnly: true,
      editFromFinal: false,
    } })
    state.wizardAddBack()
    expect(state.wizard().side).toBe('back')
    expect(state.wizard().step).toBe('capture')
    expect(state.wizard().frontOnly).toBe(false)
  })

  it('re-capture preserves watermark and resets bars (Review Focus 3)', async () => {
    // First pass: front finalized with a custom bar + watermark text.
    await commitFrontCrop()
    seedEditorState({ side: 'front' })
    seedEditorState({ bars: {
      front: [{ id: 'custom', side: 'front', x: 0.1, y: 0.1, w: 0.2, h: 0.1, source: 'manual' }],
      back: [],
    } })
    editorStateApi.setWatermarkText('front', 'USO EXCLUSIVO')

    // Re-capture: finalize again for the same side.
    seedEditorState({ wizard: { side: 'front', step: 'detect', frontDone: true, backDone: false, frontOnly: false, editFromFinal: false } })
    seedEditorState({ cornerPending: pendingBitmap() })
    await confirmManualCorners({
      topLeft: { x: 0, y: 0 },
      topRight: { x: 1000, y: 0 },
      bottomRight: { x: 1000, y: 600 },
      bottomLeft: { x: 0, y: 600 },
    })

    // Bars reset to defaults, suggestions cleared, watermark text preserved.
    const bars = useEditorState().bars().front
    const defaults = defaultBarsForSide('front')
    expect(bars.length).toBe(defaults.length)
    expect(bars.every((b, i) => b.x === defaults[i].x && b.y === defaults[i].y)).toBe(true)
    expect(useEditorState().suggestions().front).toEqual([])
    expect(useEditorState().watermark().front.text).toBe('USO EXCLUSIVO')
  })

  it('hasSideEdits / sideCaptured drive the confirm logic', async () => {
    const state = useEditorState()
    expect(state.sideCaptured('front')).toBe(false)
    expect(state.hasSideEdits('front')).toBe(false)

    await commitFrontCrop()
    expect(state.sideCaptured('front')).toBe(true)
    // Default bars + empty watermark text = no edits.
    expect(state.hasSideEdits('front')).toBe(false)

    editorStateApi.setWatermarkText('front', 'KOPIA')
    expect(state.hasSideEdits('front')).toBe(true)
  })

  it('wizardReset clears the machine and invalidates in-flight detection (F-17)', async () => {
    let resolveDetect!: (r: Awaited<ReturnType<typeof detectDocument>>) => void
    vi.mocked(detectDocument).mockImplementationOnce(
      () => new Promise((resolve) => { resolveDetect = resolve }),
    )

    const state = useEditorState()
    seedEditorState({ side: 'front' })
    const pending = applyDetection(pendingBitmap())
    await new Promise((r) => setTimeout(r, 0))

    editorStateApi.wizardReset()
    resolveDetect({
      status: 'detected',
      corners: FULL_IMAGE_QUAD,
      confidence: 0.9,
      width: 1000,
      height: 600,
    })
    await pending

    // The late resolution must not land in the fresh flow.
    expect(state.wizard()).toEqual({
      side: 'front',
      step: 'capture',
      frontDone: false,
      backDone: false,
      frontOnly: false,
      editFromFinal: false,
    })
    expect(state.cornerPending()).toBeNull()
    expect(state.detectedCorners()).toBeNull()
    expect(state.processing()).toBe(false)
  })
})

describe('wizard navigation cancellation (review C1/I4/I5)', () => {
  function pendingBitmap(): ImageBitmap {
    return { width: 1000, height: 600, close() {} } as unknown as ImageBitmap
  }

  const TRUSTED = {
    status: 'detected',
    corners: FULL_IMAGE_QUAD,
    confidence: 0.9,
    width: 1000,
    height: 600,
  } as const

  const CORNERS = {
    topLeft: { x: 0, y: 0 },
    topRight: { x: 1000, y: 0 },
    bottomRight: { x: 1000, y: 600 },
    bottomLeft: { x: 0, y: 600 },
  }

  function detectOnFront(): ReturnType<typeof useEditorState> {
    const state = useEditorState()
    seedEditorState({ side: 'front' })
    seedEditorState({ wizard: {
      side: 'front',
      step: 'detect',
      frontDone: false,
      backDone: false,
      frontOnly: false,
      editFromFinal: false,
    } })
    return state
  }

  it('wizardRetake clears the pending photo and detection corners (I4)', () => {
    const state = detectOnFront()
    seedEditorState({ cornerPending: pendingBitmap() })
    seedEditorState({ detectedCorners: {
      topLeft: FULL_IMAGE_QUAD[0],
      topRight: FULL_IMAGE_QUAD[1],
      bottomRight: FULL_IMAGE_QUAD[2],
      bottomLeft: FULL_IMAGE_QUAD[3],
    } })

    state.wizardRetake()

    expect(state.wizard().step).toBe('capture')
    expect(state.wizard().side).toBe('front')
    expect(state.cornerPending()).toBeNull()
    // Stale detection corners must not leak into the retaken photo.
    expect(state.detectedCorners()).toBeNull()
  })

  it('wizardBack mid-detection drops the late resolution (C1)', async () => {
    let resolveDetect!: (r: Awaited<ReturnType<typeof detectDocument>>) => void
    vi.mocked(detectDocument).mockImplementationOnce(
      () => new Promise((resolve) => { resolveDetect = resolve }),
    )

    const state = detectOnFront()
    const pending = applyDetection(pendingBitmap())
    await new Promise((r) => setTimeout(r, 0))

    // The user navigates back to capture while detection is in flight.
    state.wizardBack()
    expect(state.wizard().step).toBe('capture')

    resolveDetect(TRUSTED)
    await pending

    // Navigation wins: the stale run must not park its photo in
    // cornerPending or seed detectedCorners on the step navigated to —
    // otherwise confirming corners on the new photo finalizes the OLD one.
    expect(state.cornerPending()).toBeNull()
    expect(state.detectedCorners()).toBeNull()
    expect(state.processing()).toBe(false)
  })

  it('wizardRetake mid-detection cancels the stale run (C1)', async () => {
    let resolveDetect!: (r: Awaited<ReturnType<typeof detectDocument>>) => void
    vi.mocked(detectDocument).mockImplementationOnce(
      () => new Promise((resolve) => { resolveDetect = resolve }),
    )

    const state = detectOnFront()
    const pending = applyDetection(pendingBitmap())
    await new Promise((r) => setTimeout(r, 0))

    state.wizardRetake()

    expect(state.wizard().step).toBe('capture')
    expect(state.cornerPending()).toBeNull()
    expect(state.processing()).toBe(false)

    resolveDetect(TRUSTED)
    await pending

    expect(state.cornerPending()).toBeNull()
    expect(state.detectedCorners()).toBeNull()
  })

  it('confirmManualCorners mid-navigation drops the late crop (I5)', async () => {
    const state = detectOnFront()
    seedEditorState({ cornerPending: pendingBitmap() })

    let resolveCrop!: (crop: CropResult) => void
    vi.mocked(cropDocument).mockImplementationOnce(
      () => new Promise<CropResult>((resolve) => { resolveCrop = resolve }),
    )

    const pending = confirmManualCorners(CORNERS)
    await new Promise((r) => setTimeout(r, 0))

    // The user navigates away while the crop is in flight.
    state.wizardBack()

    resolveCrop(fakeCrop(1000, 600, FULL_IMAGE_QUAD))
    const accepted = await pending

    // The commit is dropped: no sources/corrected for the abandoned side and
    // no machine rewrite resurrecting the discarded session.
    expect(accepted).toBe(false)
    expect(state.sources().front).toBeNull()
    expect(state.corrected().front).toBeNull()
    expect(state.wizard().step).toBe('capture')
    expect(state.processing()).toBe(false)
  })

  it('confirmManualCorners reports a dropped commit as false', async () => {
    detectOnFront()
    seedEditorState({ cornerPending: pendingBitmap() })
    seedEditorState({ cornerPending: null })
    expect(await confirmManualCorners(CORNERS)).toBe(false)
  })})
