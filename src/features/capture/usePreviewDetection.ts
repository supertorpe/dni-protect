import { createSignal } from 'solid-js'
import { Scanner } from 'scanic'
import {
  PREVIEW_CONFIDENCE_FLOOR,
  PREVIEW_DETECTION_INTERVAL_MS,
  PREVIEW_DETECTION_MAX_PROCESSING_DIMENSION,
  PREVIEW_SCAN_HIGH_THRESHOLD,
  PREVIEW_SCAN_LOW_THRESHOLD,
  PREVIEW_SCAN_MAX_DOCUMENT_ASPECT_RATIO,
  PREVIEW_SCAN_MIN_DOCUMENT_COVERAGE_RATIO,
  PREVIEW_SCAN_MIN_OPPOSITE_SIDE_CONSISTENCY,
  PREVIEW_SCAN_MIN_RIGHT_ANGLE_SCORE,
  PREVIEW_STABILITY_FRAMES,
} from '../../models/constants'
import type { Quad } from '../../models/types'
import {
  clampGuideRect,
  cornersToQuad,
  createStabilityTracker,
  drawGuideCrop,
  evaluatePreviewQuad,
  offsetQuad,
  type GuideRect,
} from './previewDetection'

// Preview detection is a pure framing aid: the classical (Canny) detector
// runs on the main thread at a capped resolution and ~5 fps, and only
// decides WHEN to shoot. It scans only the proposed guide rect (cropped
// from the video), never anything outside the frame shown to the user,
// so background rectangles cannot trigger auto-capture. Corners are
// offset back to full-frame coordinates for evaluation and the overlay;
// the triggering quad is handed to the capture path in crop
// (clipped-bitmap) coordinates as a fallback seed only — the captured
// still is re-detected with the ML detector, which measures corners
// far better than this classical preview pass.
// The scanner is cached module-wide so camera switches do not
// re-initialise it; a failed init is not cached, so the next tick retries.
let scannerPromise: Promise<Scanner> | null = null

function getScanner(): Promise<Scanner> {
  if (!scannerPromise) {
    const promise = (async () => {
      const scanner = new Scanner({
        mode: 'detect',
        detector: 'classical',
        maxProcessingDimension: PREVIEW_DETECTION_MAX_PROCESSING_DIMENSION,
        lowThreshold: PREVIEW_SCAN_LOW_THRESHOLD,
        highThreshold: PREVIEW_SCAN_HIGH_THRESHOLD,
        maxDocumentAspectRatio: PREVIEW_SCAN_MAX_DOCUMENT_ASPECT_RATIO,
        minDocumentCoverageRatio: PREVIEW_SCAN_MIN_DOCUMENT_COVERAGE_RATIO,
        minRightAngleScore: PREVIEW_SCAN_MIN_RIGHT_ANGLE_SCORE,
        minOppositeSideConsistency: PREVIEW_SCAN_MIN_OPPOSITE_SIDE_CONSISTENCY,
      })
      await scanner.initialize()
      return scanner
    })()
    promise.catch(() => {
      if (scannerPromise === promise) scannerPromise = null
    })
    scannerPromise = promise
  }
  return scannerPromise
}

export function createPreviewDetection(opts: {
  getVideoRef: () => HTMLVideoElement | undefined
  /** The proposed frame, in video pixels; null until the video is sized. */
  getGuideRect: () => GuideRect | null
  createCropCanvas?: () => HTMLCanvasElement
  /** True while the camera is live and auto-capture is enabled. */
  isActive: () => boolean
  /** Fired with the triggering quad in clipped-bitmap (crop) coordinates. */
  onAutoCapture: (quad: Quad) => void // fallback seed; ML re-detects the still
}) {
  const [detectedQuad, setDetectedQuad] = createSignal<Quad | null>(null)
  const [ready, setReady] = createSignal(false)
  let timer: ReturnType<typeof setInterval> | null = null
  let scanning = false
  let generation = 0
  let fired = false
  let cropCanvas: HTMLCanvasElement | null = null
  const tracker = createStabilityTracker(PREVIEW_STABILITY_FRAMES)

  async function tick(): Promise<void> {
    if (scanning || !opts.isActive()) return
    const video = opts.getVideoRef()
    if (!video || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) return
    const rawGuide = opts.getGuideRect()
    if (!rawGuide) return
    const crop = clampGuideRect(rawGuide, video.videoWidth, video.videoHeight)
    scanning = true
    const gen = generation
    try {
      const scanner = await getScanner()
      if (gen !== generation || !opts.isActive()) return
      cropCanvas ??= (opts.createCropCanvas ?? (() => document.createElement('canvas')))()
      const cropped = drawGuideCrop(video, crop, cropCanvas)
      if (!cropped) return
      const result = await scanner.scan(cropped, {
        mode: 'detect',
        detector: 'classical',
        maxProcessingDimension: PREVIEW_DETECTION_MAX_PROCESSING_DIMENSION,
        lowThreshold: PREVIEW_SCAN_LOW_THRESHOLD,
        highThreshold: PREVIEW_SCAN_HIGH_THRESHOLD,
        maxDocumentAspectRatio: PREVIEW_SCAN_MAX_DOCUMENT_ASPECT_RATIO,
        minDocumentCoverageRatio: PREVIEW_SCAN_MIN_DOCUMENT_COVERAGE_RATIO,
        minRightAngleScore: PREVIEW_SCAN_MIN_RIGHT_ANGLE_SCORE,
        minOppositeSideConsistency: PREVIEW_SCAN_MIN_OPPOSITE_SIDE_CONSISTENCY,
      })
      if (gen !== generation || !opts.isActive()) return
      if (
        !result.success ||
        !result.corners ||
        (typeof result.confidence === 'number' && result.confidence < PREVIEW_CONFIDENCE_FLOOR)
      ) {
        setDetectedQuad(null)
        setReady(false)
        tracker.observe(false)
        return
      }
      // Scanic reports corners in crop coordinates; restore full-frame
      // coordinates before gating and before the overlay maps them. The
      // crop-relative quad is what the clipped capture will contain, so it
      // is the shape handed to auto-capture.
      const cropQuad = cornersToQuad(result.corners)
      const quad = offsetQuad(cropQuad, crop.x, crop.y)
      const assessment = evaluatePreviewQuad(quad, video.videoWidth, video.videoHeight)
      setDetectedQuad(quad)
      setReady(assessment.ready)
      if (assessment.ready) {
        if (!fired && tracker.observe(true)) {
          fired = true
          opts.onAutoCapture(cropQuad)
        }
      } else {
        tracker.observe(false)
      }
    } catch {
      // Preview-only failure: degrade to manual capture, never surface.
      if (gen === generation) {
        setDetectedQuad(null)
        setReady(false)
        tracker.observe(false)
      }
    } finally {
      scanning = false
    }
  }

  function start(): void {
    if (timer) return
    fired = false
    tracker.reset()
    setDetectedQuad(null)
    setReady(false)
    timer = setInterval(() => void tick(), PREVIEW_DETECTION_INTERVAL_MS)
    void tick()
  }

  function stop(): void {
    // Invalidate any in-flight scan so its late resolution cannot set
    // state or fire a capture after the camera closed.
    generation++
    if (timer) {
      clearInterval(timer)
      timer = null
    }
    tracker.reset()
    fired = false
    setDetectedQuad(null)
    setReady(false)
  }

  return { detectedQuad, ready, start, stop }
}
