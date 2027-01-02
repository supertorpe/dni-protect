/**
 * Shared named literals for rendering and thresholds. Each value exists
 * exactly once here; preview, export, worker, and state code reference these
 * instead of carrying bare copies.
 */
import type { WatermarkState } from './types'

/** Neutral gray for redaction bars, in preview and export alike (spec §7.1). */
export const REDACTION_COLOR = '#6b7280'

/** Red for the watermark, kept distinct from bars (readme requirement). */
export const WATERMARK_COLOR = '#dc2626'

/**
 * Watermark box defaults (spec §7.2): the old fixed placement ("centered at
 * 75% height, 80% width") expressed as the default box, so a fresh watermark
 * looks exactly like the pre-box-model render.
 */
export const DEFAULT_WATERMARK: WatermarkState = {
  text: '',
  x: 0.1,
  y: 0.6,
  w: 0.8,
  h: 0.3,
  fontSize: 0.045,
  rotation: 0,
}
export const WATERMARK_FONT_MIN = 0.02
export const WATERMARK_FONT_MAX = 0.15
export const WATERMARK_FONT_STEP = 0.01

/**
 * GitHub repository URL for the Topbar link (spec §11).
 * TODO placeholder — this repo has no git remote yet; user to confirm the
 * real URL before shipping.
 */
export const GITHUB_URL = 'https://github.com/supertorpe/dni-protect'

/**
 * Detections/suggestions below this confidence are not trusted: the user
 * adjusts corners manually instead (spec §10). POC evidence: the classical
 * Canny fallback produced a twisted quad at conf ≈0.45 on a low-contrast photo.
 */
export const CONFIDENCE_FLOOR = 0.5

/** Confidence given to fields decoded from the MRZ (spec §6.4). */
export const MRZ_SUGGESTION_CONFIDENCE = 0.95

/**
 * Spanish DNI card aspect ratio (width/height) — ID-1, 85.6 x 54 mm.
 * Used for placeholder sizing, the capture guide and the preview
 * auto-capture aspect gate; the guide must match the physical card or
 * real DNIs can never pass the gate.
 */
export const DNI_ASPECT_RATIO = 1.586

/**
 * Fixed Canny thresholds for preview scans. Adaptive thresholds track the
 * busy card interior and filter out the faint card border on light
 * backgrounds, so the preview uses low fixed thresholds and relies on the
 * strict geometry limits below (plus evaluatePreviewQuad) to reject
 * interior rectangles.
 */
export const PREVIEW_SCAN_LOW_THRESHOLD = 15
export const PREVIEW_SCAN_HIGH_THRESHOLD = 45
/** A DNI-ratio quad can never be this elongated; interior strips are. */
export const PREVIEW_SCAN_MAX_DOCUMENT_ASPECT_RATIO = 2.2
/** Quads smaller than this share of the scanned guide are not documents. */
export const PREVIEW_SCAN_MIN_DOCUMENT_COVERAGE_RATIO = 0.1
/** Stricter than scanic's defaults so near-rectangles win over trapezoids. */
export const PREVIEW_SCAN_MIN_RIGHT_ANGLE_SCORE = 0.6
export const PREVIEW_SCAN_MIN_OPPOSITE_SIDE_CONSISTENCY = 0.6
/**
 * Long-edge cap for live preview detection frames (classical scanic).
 * 640, not 480: a scan costs ~30 ms, so the extra resolution that sharpens
 * corners on real camera frames is nearly free.
 */
export const PREVIEW_DETECTION_MAX_PROCESSING_DIMENSION = 640
/** Interval between live preview detection ticks (~4 fps). */
export const PREVIEW_DETECTION_INTERVAL_MS = 250
/**
 * Consecutive ready frames required before auto-capture fires. Three
 * (~500 ms of settled framing): auto-capture shoots without user
 * confirmation, so a transient good frame mid-gesture must not fire it.
 * The preview still shows the quad and "ready" hint from the first frame.
 */
export const PREVIEW_STABILITY_FRAMES = 3
/** Relative tolerance on the quad aspect ratio vs the DNI guide ratio. */
export const PREVIEW_ASPECT_TOLERANCE = 0.18
/** Max deviation from a right angle for a quad to count as orthogonal. */
export const PREVIEW_MAX_CORNER_DEVIATION_DEG = 18
/** Minimum quad area as a fraction of the frame for auto-capture. */
export const PREVIEW_MIN_COVERAGE = 0.15
/** Max ratio between opposite side lengths (perspective skew guard). */
export const PREVIEW_MAX_OPPOSITE_SIDE_RATIO = 1.25
/**
 * Confidence floor for the live preview detector only. Stricter than the
 * ML CONFIDENCE_FLOOR: auto-capture fires without user confirmation, so
 * a weak-but-valid guess is not good enough to shoot on. Scanic caps
 * invalid quads near 0.33, and real cards score well above 0.7.
 */
export const PREVIEW_CONFIDENCE_FLOOR = 0.55
/** Minimum distance from the frame edge, as a fraction of the frame size. */
export const PREVIEW_EDGE_MARGIN_FRACTION = 0.015

/** Default timeout for a worker request (OCR and document detection). */
export const WORKER_REQUEST_TIMEOUT_MS = 120000

/** Long-edge cap for warped/corrected card output. */
export const WARP_MAX_DIM = 2500

/** Long-edge cap passed to the scanic scanner (ML and classical paths). */
export const DETECTION_MAX_PROCESSING_DIMENSION = 1200

/** Minimum normalized size for a redaction bar or watermark box while resizing. */
export const MIN_BAR_SIZE = 0.02

/** Rectangle placed by the "add bar" control (normalized). */
export const DEFAULT_MANUAL_BAR_RECT = { x: 0.4, y: 0.4, w: 0.2, h: 0.1 }

/** Poll interval while waiting for the camera video element to appear. */
export const CAMERA_POLL_MS = 30