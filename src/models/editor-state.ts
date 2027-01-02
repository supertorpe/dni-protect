import { batch, createSignal } from 'solid-js'
import type { Side, RedactionBar, DetectedField, CropResult, Quad, WatermarkState, CornerPoints } from './types'
import { CONFIDENCE_FLOOR, DEFAULT_WATERMARK } from './constants'

import { useSettings } from './settings'
import { detectDocument } from '../services/document-detection.service'
import { cropDocument, findHomography, applyHomography } from '../services/warpPerspective'
import { runOcr, terminateOcr, cancelOcr, OcrTerminatedError } from '../services/ocr/ocr.service'
import { defaultBarsForSide } from './defaults'
import {
  barFromField,
  hasSideEditsFor,
  makeBarId,
  mergeOcrBars,
  patchBar,
  patchWatermarkValue,
  stepWatermarkFontSize,
  withBar,
  withoutBar,
  withoutSuggestion,
} from './editor-ops'
import {
  createWizardState,
  next as wizardNext,
  backAction,
  chooseFrontOnly as wizardChooseFrontOnly,
  addBack as wizardAddBack,
  editSideFromFinal as wizardEditSideFromFinal,
  type WizardState,
} from './wizard-state'

const [side, setSide] = createSignal<Side>('front')
const [sources, setSources] = createSignal<Record<Side, ImageBitmap | null>>({
  front: null,
  back: null,
})
const [corrected, setCorrected] = createSignal<Record<Side, CropResult | null>>({
  front: null,
  back: null,
})
const [bars, setBars] = createSignal<Record<Side, RedactionBar[]>>({
  front: [],
  back: [],
})
const [watermark, setWatermark] = createSignal<Record<Side, WatermarkState>>({
  front: { ...DEFAULT_WATERMARK },
  back: { ...DEFAULT_WATERMARK },
})
// The back watermark defaults to the front one: front edits mirror into
// the back until the user edits the back watermark itself, at which
// point the two diverge and stay independent.
const [backWatermarkCustomized, setBackWatermarkCustomized] = createSignal(false)
const [suggestions, setSuggestions] = createSignal<Record<Side, DetectedField[]>>({
  front: [],
  back: [],
})

// Settings live in the shared reactive store (models/settings.ts, F-01):
// i18n writes the locale through the same signal, so no snapshot here can
// go stale and revert another owner's write.
const { settings, updateSettings } = useSettings()
// Per-side B&W (spec §5.3): starts from the persisted app default (on),
// each side can be toggled independently for the session.
const [bw, setBw] = createSignal<Record<Side, boolean>>({
  front: settings().bwDefault,
  back: settings().bwDefault,
})
const [processing, setProcessing] = createSignal(false)
const [error, setError] = createSignal<string | null>(null)
// Raw bitmap awaiting manual corner adjustment (detection failed or was
// low-confidence). While set, the app shows the corner-adjust UI (spec §10).
const [cornerPending, setCornerPending] = createSignal<ImageBitmap | null>(null)
// Corner quad detection trusted for the side currently being captured (spec
// §6: the wizard's detect step is ALWAYS shown and seeds its corner editor
// from the detection result). Cleared by finalizeSide/reset — wired in Task 17.
const [detectedCorners, setDetectedCorners] = createSignal<CornerPoints | null>(null)
// Detection lifecycle epoch (F-17): bumped whenever the user cancels the
// flow (reset / closing the capture sheet), invalidating any in-flight
// applyDetection run so its late resolution cannot mutate global state.
let detectionEpoch = 0
// OCR lifecycle epoch (F-16): bumped on every finalizeSide / high-accuracy
// re-run / reset, so a stale runOcrForSide resolving after a re-capture
// cannot append its fields on top of the new run's.
let ocrEpoch = 0
// Background OCR runs currently in flight (F-30): guards the ocrBusy flag
// against overlapping finalize runs clearing it early.
let ocrRunsInFlight = 0
const [ocrBusy, setOcrBusy] = createSignal(false)
const [ocrStage, setOcrStage] = createSignal<string | null>(null)
const [ocrProgress, setOcrProgress] = createSignal<number | null>(null)
// The rectangle confirmed on the detect step, per side. finalizeSide
// clears detectedCorners on commit, so without this a Back from
// obfuscate would re-seed the corner editor from the default inset
// instead of the rectangle the user just set up. Cleared when a fresh
// capture starts detection for the side.
const [lastConfirmedCorners, setLastConfirmedCorners] = createSignal<Record<Side, CornerPoints | null>>({
  front: null,
  back: null,
})

// Wizard navigation state (Task 17, spec §6): the capture→detect→obfuscate
// machine lives here; the modal renders it and the actions advance it.
const [wizard, setWizard] = createSignal<WizardState>(createWizardState())

/**
 * Read-only getters plus domain actions (F-02): raw signal setters are no
 * longer part of the public surface, so components cannot mutate a slice
 * behind the actions' invariants (bar normalization, watermark clamping,
 * wizard transitions). Tests seed state via seedEditorState below.
 */
export function useEditorState() {
  return {
    side: () => side(),
    /** Keep the working side aligned with the wizard machine's side. */
    setWorkingSide: setSide,
    sources: () => sources(),
    corrected: () => corrected(),
    bars: () => bars(),
    watermark: () => watermark(),
    suggestions: () => suggestions(),
    bw: () => bw(),
    /** Toggle B&W for one side (the other side keeps its own value). */
    setSideBw: (s: Side, value: boolean) =>
      setBw((prev) => ({ ...prev, [s]: value })),
    settings: () => settings(),
    processing: () => processing(),
    ocrBusy: () => ocrBusy(),
    ocrStage: () => ocrStage(),
    /** Overall OCR progress 0..100, or null when no run is reporting it. */
    ocrProgress: () => ocrProgress(),
    error: () => error(),
    /** Dismiss the current error banner. */
    clearError: () => setError(null),
    cornerPending: () => cornerPending(),
    /** Park (or clear) the raw bitmap awaiting manual corner adjustment. */
    setPendingBitmap: setCornerPending,
    detectedCorners: () => detectedCorners(),
    /** Drop the detection result seeding the corner editor. */
    clearDetectedCorners: () => setDetectedCorners(null),
    /** The last rectangle confirmed on the detect step, per side (Back restore). */
    lastConfirmedCorners: () => lastConfirmedCorners(),
    // Wizard (Task 17): machine state + navigation actions. The modal owns
    // rendering; editor-state owns the state.
    wizard: () => wizard(),
    wizardGo: () => setWizard((s) => wizardNext(s)),
    // backAction may resolve to 'close' (the first-position case); the
    // modal handles 'close' itself — editor-state stores only machine state.
    // Navigation wins over in-flight work (review C1/I4): leaving a step
    // discards the pending photo and cancels an in-flight detection/crop,
    // so a late resolution can never land on the step navigated to.
    wizardBack: () => {
      const action = backAction(wizard())
      if (action === 'close') return
      discardPendingPhoto()
      setWizard(() => action)
    },
    // Retake is a machine transition (review S3): it lives here, not as an
    // ad-hoc setWizard in App, and it cancels in-flight work like wizardBack.
    wizardRetake: () => {
      discardPendingPhoto()
      setWizard((s) => ({ ...s, step: 'capture', editFromFinal: false }))
    },
    wizardChooseFrontOnly: () => setWizard((s) => wizardChooseFrontOnly(s)),
    wizardAddBack: () => setWizard((s) => wizardAddBack(s)),
    wizardEditSideFromFinal: (s: Side) => setWizard((w) => wizardEditSideFromFinal(w, s)),
    wizardReset: wizardReset,
    /** True when this side has user edits (non-default bars or watermark text). */
    hasSideEdits: (s: Side) => hasSideEditsFor(s, sources(), bars(), watermark()),
    /** True when this side has a committed source bitmap. */
    sideCaptured: (s: Side) => sources()[s] !== null,
  }
}

/**
 * Test fixture seeding (F-02): writes signal slices directly so component
 * tests can arrange state without production actions. Deliberately not part
 * of useEditorState()'s return — production code mutates through actions.
 */
export function seedEditorState(patch: {
  side?: Side
  sources?: Record<Side, ImageBitmap | null>
  corrected?: Record<Side, CropResult | null>
  bars?: Record<Side, RedactionBar[]>
  watermark?: Record<Side, WatermarkState>
  suggestions?: Record<Side, DetectedField[]>
  bw?: Record<Side, boolean>
  processing?: boolean
  ocrBusy?: boolean
  ocrStage?: string | null
  ocrProgress?: number | null
  error?: string | null
  cornerPending?: ImageBitmap | null
  detectedCorners?: CornerPoints | null
  lastConfirmedCorners?: Record<Side, CornerPoints | null>
  wizard?: WizardState
}): void {
  if (patch.side !== undefined) setSide(patch.side)
  if (patch.sources !== undefined) setSources(patch.sources)
  if (patch.corrected !== undefined) setCorrected(patch.corrected)
  if (patch.bars !== undefined) setBars(patch.bars)
  if (patch.watermark !== undefined) {
    setWatermark(patch.watermark)
    // A seeded back watermark that already differs from the front one
    // counts as customized; identical seeds keep mirroring.
    setBackWatermarkCustomized(
      JSON.stringify(patch.watermark.back) !== JSON.stringify(patch.watermark.front),
    )
  }
  if (patch.suggestions !== undefined) setSuggestions(patch.suggestions)
  if (patch.bw !== undefined) setBw(patch.bw)
  if (patch.processing !== undefined) setProcessing(patch.processing)
  if (patch.ocrBusy !== undefined) setOcrBusy(patch.ocrBusy)
  if (patch.ocrStage !== undefined) setOcrStage(patch.ocrStage)
  if (patch.ocrProgress !== undefined) setOcrProgress(patch.ocrProgress)
  if (patch.error !== undefined) setError(patch.error)
  if (patch.cornerPending !== undefined) setCornerPending(patch.cornerPending)
  if (patch.detectedCorners !== undefined) setDetectedCorners(patch.detectedCorners)
  if (patch.lastConfirmedCorners !== undefined) setLastConfirmedCorners(patch.lastConfirmedCorners)
  if (patch.wizard !== undefined) setWizard(patch.wizard)
}

/**
 * Map a box from source-image pixel space into corrected-canvas pixel space
 * using the homography between the detected quad and the corrected rect.
 */
export function mapBoxToCorrected(box: Quad, crop: CropResult): Quad {
  const dstRect: Quad = [
    { x: 0, y: 0 },
    { x: crop.width, y: 0 },
    { x: crop.width, y: crop.height },
    { x: 0, y: crop.height },
  ]
  // findHomography(src, dst) maps src → dst; here src = detected quad in
  // source space, dst = the axis-aligned corrected rect.
  const H = findHomography(crop.quad, dstRect)
  return box.map((p) => applyHomography(H, p.x, p.y)) as Quad
}

/**
 * Build a CropResult covering the whole source image (identity correction).
 * Used when detection fails so the user can still edit manually.
 */
function identityCrop(source: CanvasImageSource & { width: number; height: number }): CropResult {
  const canvas = document.createElement('canvas')
  canvas.width = source.width
  canvas.height = source.height
  const ctx = canvas.getContext('2d')
  if (ctx) ctx.drawImage(source, 0, 0)
  const quad: Quad = [
    { x: 0, y: 0 },
    { x: source.width, y: 0 },
    { x: source.width, y: source.height },
    { x: 0, y: source.height },
  ]
  return { canvas, quad, width: source.width, height: source.height }
}

/**
 * Commit a corrected crop for the current side: seed default bars, clear
 * stale suggestions, mark the side done in the wizard, and kick off OCR.
 */
function finalizeSide(
  bitmap: ImageBitmap,
  currentSide: Side,
  cropResult: CropResult,
  confirmedCorners?: CornerPoints,
): void {
  // Invalidate any OCR run still in flight for a previous capture of this
  // (or any) side before starting the new one (F-16).
  ocrEpoch++
  setSide(currentSide)
  setSources((prev) => ({ ...prev, [currentSide]: bitmap }))
  setCorrected((prev) => ({ ...prev, [currentSide]: cropResult }))
  setBars((prev) => ({ ...prev, [currentSide]: defaultBarsForSide(currentSide) }))
  // Re-capturing a side replaces its bars AND clears its suggestions: stale
  // fields from the previous photo would otherwise accumulate across captures.
  setSuggestions((prev) => ({ ...prev, [currentSide]: [] }))
  setDetectedCorners(null)
  // Remember the rectangle the user confirmed so Back from obfuscate
  // re-seeds the corner editor from it instead of the default inset.
  // Only a successful crop stores it: the identity-crop fallback has no
  // trusted quad to restore.
  if (confirmedCorners) {
    setLastConfirmedCorners((prev) => ({ ...prev, [currentSide]: confirmedCorners }))
  }
  // Wizard: mark this side done and park the machine at the side's obfuscate
  // step (the crop is committed — the user lands on the obfuscation UI).
  // Done-flags are set first because next() derives its destination from
  // them (b-obfuscate + backDone → final). The modal's side-sync effect
  // keeps editor-state's side aligned with the machine.
  batch(() => {
    // Align the machine's side to the side being committed — the machine is
    // the single writer of side/step; editor-state's side() is just the
    // working side this flow's actions read. (In the UI they never diverge:
    // the modal syncs one from the other on every wizard move.)
    setWizard((s) => ({
      ...s,
      side: currentSide,
      frontDone: s.frontDone || currentSide === 'front',
      backDone: s.backDone || currentSide === 'back',
    }))
    setWizard((s) => {
      if (s.step === 'detect') return wizardNext(s)
      // Re-finalize from another position (e.g. an edit jump): jump to
      // this side's obfuscate directly.
      return { ...s, step: 'obfuscate', editFromFinal: false }
    })
  })

  // Run OCR in the background, but surface the busy state for its
  // duration (F-30): previously the run completed invisibly after the
  // detection spinner had already cleared. OCR busy is its own signal,
  // not `processing`: re-capture guards key off `processing`, and a
  // re-capture during background OCR must still commit (the epoch guard
  // in runOcrForSide drops the stale run instead). A superseding
  // finalize bumps the epoch, so only the current run clears the flag.
  const runEpoch = ocrEpoch
  ocrRunsInFlight++
  setOcrBusy(true)
  void runOcrForSide(bitmap, currentSide, cropResult).finally(() => {
    ocrRunsInFlight--
    if (ocrRunsInFlight === 0 && runEpoch === ocrEpoch) {
      setOcrBusy(false)
      setOcrStage(null)
      setOcrProgress(null)
    }
  })
}

/**
 * A preview quad whose corners sit on the bitmap edge is the guide clip's
 * own boundary, not the card: when the card fills the guide, the classical
 * preview detector returns the crop rectangle itself (it passes every
 * geometry gate, since the guide is DNI-ratio by construction). Such a
 * shape must never seed the corner editor.
 */
function isPreviewQuadHuggingEdges(quad: Quad, width: number, height: number): boolean {
  const marginX = width * 0.01
  const marginY = height * 0.01
  return quad.some(
    (p) => p.x <= marginX || p.x >= width - marginX || p.y <= marginY || p.y >= height - marginY,
  )
}

function seedDetectedCorners(bitmap: ImageBitmap, quad: Quad): void {
  batch(() => {
    setCornerPending(bitmap)
    setDetectedCorners({
      topLeft: quad[0],
      topRight: quad[1],
      bottomRight: quad[2],
      bottomLeft: quad[3],
    })
  })
}

/**
 * Detect an auto-captured photo. The live preview only decides WHEN to
 * shoot; its classical quad is a poor measurer (it can return the guide
 * clip's own boundary when the card fills the frame), so the captured
 * still goes through the same ML detection as an import or manual shot.
 * The preview quad (in the bitmap's own coordinates — the capture was
 * clipped to the same guide the preview scanned) is only a fallback when
 * ML finds nothing or the worker fails, unless it hugs the clip edges.
 * The user still confirms/adjusts before any commit.
 */
export async function applyAutoCaptureDetection(bitmap: ImageBitmap, previewCorners: Quad): Promise<void> {
  // Same re-entrancy / cancellation discipline as applyDetection.
  if (processing()) return
  const epoch = detectionEpoch
  // A fresh photo supersedes any rectangle confirmed for a previous one.
  setLastConfirmedCorners((prev) => ({ ...prev, [side()]: null }))
  setProcessing(true)
  setError(null)
  try {
    const detection = await detectDocument(bitmap)
    if (epoch !== detectionEpoch) return
    if (
      detection.status === 'detected' &&
      detection.corners !== null &&
      detection.confidence >= CONFIDENCE_FLOOR
    ) {
      seedDetectedCorners(bitmap, detection.corners)
      return
    }
    if (isPreviewQuadHuggingEdges(previewCorners, bitmap.width, bitmap.height)) {
      // Neither detector produced a trustworthy shape: manual corners.
      batch(() => {
        setDetectedCorners(null)
        setCornerPending(bitmap)
      })
      return
    }
    seedDetectedCorners(bitmap, previewCorners)
  } catch (err) {
    if (epoch !== detectionEpoch) return
    console.error('Auto-capture detection failed:', err)
    // The worker failing must not discard a preview shape that already
    // passed three stable gated frames; the editor can fix it.
    seedDetectedCorners(bitmap, previewCorners)
  } finally {
    if (epoch === detectionEpoch) setProcessing(false)
  }
}

/**
 * Apply detection to a bitmap: detect document, crop, seed default bars, run OCR.
 *
 * When detection fails or comes back below the confidence threshold, the
 * bitmap is parked in `cornerPending` and the app shows the manual corner
 * adjustment UI instead (spec §10) — the user confirms corners, skips the
 * crop, or retakes.
 */
export async function applyDetection(bitmap: ImageBitmap): Promise<void> {
  // Re-entrancy guard (F-03), matching confirmManualCorners/skipCrop: the
  // detect screen's retry button stays clickable during a re-detect, and the
  // capture sheet stays mounted during detection, so a second import or
  // retry could overlap this run. Overlapping runs each reached
  // finalizeSide — suggestions with colliding ids, and the first finally
  // clearing the spinner while the second run was still in flight.
  if (processing()) return

  // Cancellation epoch (F-17): the user can close the capture sheet or reset
  // the session while detection is in flight; their navigation wins over this
  // run's late resolution, which must not mutate step/cornerPending.
  const epoch = detectionEpoch
  // A fresh photo supersedes any rectangle confirmed for a previous one.
  setLastConfirmedCorners((prev) => ({ ...prev, [side()]: null }))
  setProcessing(true)
  setError(null)

  try {
    // Run detection.
    const detection = await detectDocument(bitmap)
    if (epoch !== detectionEpoch) return

    const trusted =
      detection.status === 'detected' &&
      detection.corners !== null &&
      detection.confidence >= CONFIDENCE_FLOOR

    if (trusted) {
      // Wizard semantics (spec §6): a trusted detection seeds the corner
      // editor — the detect step stays visible and the user confirms (or
      // skips the crop). No auto-commit: the commit happens in
      // confirmManualCorners.
      batch(() => {
        setProcessing(false)
        setCornerPending(bitmap)
        const q = detection.corners!
        setDetectedCorners({
          topLeft: q[0],
          topRight: q[1],
          bottomRight: q[2],
          bottomLeft: q[3],
        })
      })
    } else {
      // Detection failed / low confidence — manual corner adjustment
      // (docura pattern, spec §10). The identity-crop fallback is still
      // available from that screen ("continue without cropping").
      batch(() => {
        setDetectedCorners(null)
        setCornerPending(bitmap)
      })
    }
  } catch (err) {
    if (epoch !== detectionEpoch) return
    console.error('Detection failed:', err)
    setError('error.detectionFailed')
    // Failures degrade to manual corner adjustment exactly like a
    // non-trusted result (F-19): the photo is parked, not dropped.
    batch(() => {
      setDetectedCorners(null)
      setCornerPending(bitmap)
    })
  } finally {
    // Only this run's epoch may clear the spinner: a cancelled run must not
    // stomp on a detection started after the cancellation.
    if (epoch === detectionEpoch) setProcessing(false)
  }
}

/**
 * Cancel an in-flight detection run (F-17): invalidates its epoch so the
 * late resolution is dropped, and clears the spinner. Used when the user
 * navigates away mid-detection (e.g. closing the capture sheet).
 */
export function cancelPendingDetection(): void {
  detectionEpoch++
  setProcessing(false)
}

/**
 * Discard the pending photo and any in-flight work (review C1/I4): bump the
 * detection epoch (late detection/crop resolutions are dropped), clear the
 * spinner, and clear the corner-editor state. Used by every wizard navigation
 * that leaves the current photo behind (back / retake / a freshly imported
 * photo). Note: cancelPendingDetection's epoch++ AND setProcessing(false) are
 * both required — a bare epoch bump would let the stale run's finally clear
 * the spinner of a detection started afterwards.
 */
function discardPendingPhoto(): void {
  cancelPendingDetection()
  batch(() => {
    setCornerPending(null)
    setDetectedCorners(null)
  })
}

/**
 * Confirm manually adjusted corners and crop with them.
 *
 * The pending bitmap is held until the crop actually commits: nulling it
 * while the detect step is still active re-renders the corner screen with a
 * null image (scanic throws "No image provided") and trips its
 * no-pending-bitmap guard. The commit (pending cleared + step 'edit') is
 * batched so observers never see the intermediate state.
 *
 * Returns whether the commit was accepted: false when the guard bails
 * (no pending bitmap / processing) or the run was cancelled mid-crop by
 * wizard navigation or a reset (review I5 — the epoch check mirrors
 * applyDetection's, so a late crop can never resurrect a discarded
 * session). Navigation is commit-driven: finalizeSide advances the wizard,
 * so a dropped commit simply leaves the user where they were.
 */
export async function confirmManualCorners(corners: CornerPoints): Promise<boolean> {
  const bitmap = cornerPending()
  // Re-entrancy guard: a second confirm/skip while a crop is in flight would
  // race two commits (double-click, or skip during a pending confirm).
  if (!bitmap || processing()) return false
  const currentSide = side()
  // Cancellation epoch (F-17/I5): navigation or a reset during the crop await
  // invalidates this run's commit.
  const epoch = detectionEpoch

  setProcessing(true)
  try {
    const quad: Quad = [corners.topLeft, corners.topRight, corners.bottomRight, corners.bottomLeft]
    const crop = await cropDocument(bitmap, quad)
    if (epoch !== detectionEpoch) return false
    batch(() => {
      setCornerPending(null)
      finalizeSide(bitmap, currentSide, crop, corners)
    })
    return true
  } catch (err) {
    if (epoch !== detectionEpoch) return false
    console.error('Manual crop failed:', err)
    // Cropping failed — fall back to editing the uncropped image so the
    // user is never stuck (manual redaction always available, spec §3).
    batch(() => {
      setCornerPending(null)
      finalizeSide(bitmap, currentSide, identityCrop(bitmap))
    })
    return true
  } finally {
    // Only this run's epoch may clear the spinner (applyDetection pattern).
    if (epoch === detectionEpoch) setProcessing(false)
  }
}

/**
 * Run OCR for a side and map results to suggestions.
 * OCR boxes come back in source-image pixel space; they are mapped into
 * corrected-canvas pixel space here so suggestions and bars agree.
 */
async function runOcrForSide(
  bitmap: ImageBitmap,
  currentSide: Side,
  cropResult: CropResult,
): Promise<void> {
  const epoch = ocrEpoch
  try {
    const result = await runOcr(bitmap, currentSide, {
      highAccuracy: settings().highAccuracy,
      onProgress: (stage, percent) => {
        if (epoch === ocrEpoch) {
          setOcrStage(stage)
          setOcrProgress(percent ?? null)
        }
      },
    })
    // A re-capture (or a high-accuracy re-run) superseded this run while it
    // was in flight: its fields belong to the old photo/crop, so drop them
    // instead of appending on top of the new run's suggestions (F-16).
    if (epoch !== ocrEpoch) return

    // Apply fields (score >= the confidence floor) as bars, mapped to
    // corrected space. mergeOcrBars keeps only the fields covering a
    // value slot (front: EMISIÓN / VALIDEZ / NUM SOPORTE; back: the
    // rotated-pass EQUIPO) — every other detected text gets no
    // rectangle. The suggestions list is not used for this — its UI
    // is hidden and accepting from it would duplicate a bar that is
    // already applied.
    const fields: DetectedField[] = result.fields
      .filter((f) => f.confidence >= CONFIDENCE_FLOOR)
      .map((f, idx) => ({
        id: `suggestion-${currentSide}-${idx}`,
        label: f.text,
        box: mapBoxToCorrected(f.box, cropResult),
        text: f.text,
        confidence: f.confidence,
        side: currentSide,
        pass: f.pass,
      }))
    const ocrBars = fields
      .map((field) => barFromField(field, cropResult))
      .filter((bar) => bar.w > 0 && bar.h > 0)

    setBars((prev) => ({ ...prev, [currentSide]: mergeOcrBars(prev[currentSide], ocrBars, currentSide) }))
    setSuggestions((prev) => ({ ...prev, [currentSide]: [] }))
  } catch (err) {
    if (epoch !== ocrEpoch) return
    // OCR failure is non-fatal — user can still edit manually.
    // A termination (high-accuracy toggle / reset) is an expected outcome,
    // not an error worth a console warning. Discriminate by type, not by
    // message text (F-26).
    if (err instanceof OcrTerminatedError) return
    console.error('OCR failed:', err)
    // Spec §10 promises an explanation, not silence: surface the localized
    // key (present in all four dictionaries) through the editor's error
    // banner, which the user can dismiss.
    setError('editor.ocrFailed')
  }
}

/**
 * Accept a suggestion and add it as a bar. The suggestion box is already in
 * corrected-canvas pixel space; normalize by the corrected canvas dimensions.
 */
export function acceptSuggestion(field: DetectedField): void {
  const currentSide = field.side
  const crop = corrected()[currentSide]
  if (!crop) return

  setBars((prev) => ({
    ...prev,
    [currentSide]: withBar(prev[currentSide], barFromField(field, crop)),
  }))

  // Remove from suggestions.
  setSuggestions((prev) => ({
    ...prev,
    [currentSide]: withoutSuggestion(prev[currentSide], field.id),
  }))
}

/**
 * Dismiss a suggestion.
 */
export function dismissSuggestion(currentSide: Side, id: string): void {
  setSuggestions((prev) => ({
    ...prev,
    [currentSide]: withoutSuggestion(prev[currentSide], id),
  }))
}

/**
 * Add a manual bar.
 */
export function addManualBar(currentSide: Side, rect: { x: number; y: number; w: number; h: number }): void {
  const newBar: RedactionBar = { id: makeBarId(), side: currentSide, ...rect, source: 'manual' }
  setBars((prev) => ({
    ...prev,
    [currentSide]: withBar(prev[currentSide], newBar),
  }))
}

/**
 * Move a bar.
 */
export function moveBar(currentSide: Side, id: string, rect: { x: number; y: number; w: number; h: number }): void {
  setBars((prev) => ({
    ...prev,
    [currentSide]: patchBar(prev[currentSide], id, rect),
  }))
}

/**
 * Remove a bar.
 */
export function removeBar(currentSide: Side, id: string): void {
  setBars((prev) => ({
    ...prev,
    [currentSide]: withoutBar(prev[currentSide], id),
  }))
}

/**
 * Reset bars to defaults.
 */
export function resetDefaults(currentSide: Side): void {
  setBars((prev) => ({
    ...prev,
    [currentSide]: defaultBarsForSide(currentSide),
  }))
}

/**
 * Apply a watermark edit to one side, mirroring front edits into the
 * back while the back watermark has not been customized yet. Editing
 * the back marks it customized so later front edits no longer
 * overwrite it.
 */
function editWatermark(
  currentSide: Side,
  edit: (current: WatermarkState) => WatermarkState,
): void {
  if (currentSide === 'back') setBackWatermarkCustomized(true)
  setWatermark((prev) => {
    const next = { ...prev, [currentSide]: edit(prev[currentSide]) }
    if (currentSide === 'front' && !backWatermarkCustomized()) {
      next.back = edit(prev.back)
    }
    return next
  })
}

/**
 * Set watermark text for a side (box geometry untouched).
 */
export function setWatermarkText(currentSide: Side, text: string): void {
  editWatermark(currentSide, (current) => ({ ...current, text }))
}

/**
 * Patch part of a side's watermark box (drag/resize handlers).
 */
export function patchWatermark(currentSide: Side, patch: Partial<WatermarkState>): void {
  editWatermark(currentSide, (current) => patchWatermarkValue(current, patch))
}

/**
 * Increase/decrease the watermark font size (A−/A+ controls), clamped to the
 * model bounds.
 */
export function bumpWatermarkFontSize(currentSide: Side, dir: 1 | -1): void {
  editWatermark(currentSide, (current) => ({
    ...current,
    fontSize: stepWatermarkFontSize(current.fontSize, dir),
  }))
}

/**
 * Toggle high accuracy mode.
 *
 * The OCR engine is model-tier-bound: toggling disposes it (terminateOcr,
 * which settles any in-flight run) and re-runs OCR for the side currently
 * being edited, so the new tier actually takes effect (plan Task 11 step 8).
 * Stale suggestions from the previous run are cleared first.
 */
export function setHighAccuracy(enabled: boolean): void {
  updateSettings({ highAccuracy: enabled })

  terminateOcr()
  ocrEpoch++

  const currentSide = side()
  const bitmap = sources()[currentSide]
  const crop = corrected()[currentSide]
  if (bitmap && crop) {
    setSuggestions((prev) => ({ ...prev, [currentSide]: [] }))
    setProcessing(true)
    void runOcrForSide(bitmap, currentSide, crop).finally(() => setProcessing(false))
  }
}

/**
 * Reset the wizard flow without touching app state: used when the wizard
 * closes or restarts. Bumps the detection epoch (F-17) so an in-flight
 * detection cannot land into the fresh flow.
 */
export function wizardReset(): void {
  // Invalidate any in-flight detection run (F-17): the user cancelled the
  // flow, so its late resolution must not mutate step/cornerPending.
  detectionEpoch++
  ocrEpoch++
  setSide('front')
  setSources({ front: null, back: null })
  setCorrected({ front: null, back: null })
  setBars({ front: [], back: [] })
  setWatermark({ front: { ...DEFAULT_WATERMARK }, back: { ...DEFAULT_WATERMARK } })
  setBackWatermarkCustomized(false)
  setSuggestions({ front: [], back: [] })
  setBw({ front: settings().bwDefault, back: settings().bwDefault })
  setCornerPending(null)
  setDetectedCorners(null)
  setLastConfirmedCorners({ front: null, back: null })
  setError(null)
  setProcessing(false)
  setWizard(createWizardState())
  // Keep the worker/engine warm so the next capture doesn't re-download
  // bundles/models; just drop in-flight requests.
  cancelOcr()
}