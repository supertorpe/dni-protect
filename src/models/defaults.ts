import type { RedactionBar, Side } from './types'

/**
 * Geometry-first default redaction bars (spec §6.5) — independent of OCR.
 *
 * Coordinates are normalized rects on the corrected (axis-aligned, warped)
 * card. VALUE-ONLY (spec §7.1): each bar covers the printed VALUE and not the
 * field label.
 *
 * Measurement method (2026-12-29, Chrome DevTools over `pnpm build` +
 * preview): the sample photos were imported through the real capture→detect
 * flow; the detector produced the corrected canvases recorded below. On each
 * canvas the label band and the value band were separated with an ink profile
 * (luminance < 120 per row/column), then each value's ink bounding box was
 * taken inside a window that excludes its label, and padded ~3 px:
 *
 *   frontal-dni-40.jpeg  → corrected 940×576
 *     EMISIÓN value "02 06 2021": ink x 377–537, y 363–386 (label y 348–359)
 *     VALIDEZ value "02 06 2031": ink x 564–724, y 363–386 (label y 348–359)
 *     NUM SOPORTE value "CAA000000": ink x 379–527, y 422–443 (label y 400–413)
 *   Reverso-DNI-40.jpeg  → card edges x 22–982, y 14–618 (960×604)
 *     EQUIPO value "28391A6DK": ink x 59–80, y 190–339, i.e. normalized
 *     x 0.0385–0.0604, y 0.2914–0.5377 (vertical; label column x 39–52,
 *     y 240–291, i.e. x 0.0177–0.0313 — the value sits right of the label)
 *
 * The label/value separation and the coverage contract are pinned by
 * `defaults.test.ts` (value-only geometry describe block).
 *
 * Front card layout (landscape card ~1.63:1 as corrected from photos): the
 * data block sits right of the photo — EMISIÓN and VALIDEZ are the two date
 * rows side by side; NUM SOPORTE is the support number line below them.
 *
 * Back card layout: EQUIPO is the vertical strip on the left edge
 * (reads sideways; detected via the 90°-rotated OCR pass).
 */
export interface BarSlot {
  x: number
  y: number
  w: number
  h: number
}

const FRONT_SLOTS: Record<string, BarSlot> = {
  // Value ink x 377–537, y 363–386 on the 940×576 corrected canvas + ~3 px.
  // Label sits above the value (y 348–359).
  emision: { x: 0.399, y: 0.625, w: 0.176, h: 0.05 },
  // Value ink x 564–724, y 363–386 on the 940×576 corrected canvas + ~3 px.
  // Label sits above the value (y 348–359).
  validez: { x: 0.597, y: 0.625, w: 0.177, h: 0.05 },
  // Value ink x 379–527, y 422–443 on the 940×576 corrected canvas + ~3 px.
  // Label sits above the value (y 400–413).
  soporte: { x: 0.4, y: 0.727, w: 0.164, h: 0.047 },
}

const BACK_SLOTS: Record<string, BarSlot> = {
  // Value ink normalized x 0.0385–0.0604, y 0.2914–0.5377 + ~3 px pad;
  // starts right of the vertical EQUIPO label column (ends x 0.0313),
  // so the bar covers the numeric value next to it, not the label.
  equipo: { x: 0.035, y: 0.286, w: 0.028, h: 0.256 },
}

function bar(id: string, side: Side, slot: BarSlot): RedactionBar {
  return {
    id,
    side,
    x: slot.x,
    y: slot.y,
    w: slot.w,
    h: slot.h,
    source: 'default',
  }
}

/** Default bars pre-selected for the front (portrait card). */
export function defaultBarsForFront(): RedactionBar[] {
  return [
    bar('default-front-emision', 'front', FRONT_SLOTS.emision),
    bar('default-front-validez', 'front', FRONT_SLOTS.validez),
    bar('default-front-soporte', 'front', FRONT_SLOTS.soporte),
  ]
}

/** Default bars pre-selected for the back (EQUIPO vertical strip). */
export function defaultBarsForBack(): RedactionBar[] {
  return [bar('default-back-equipo', 'back', BACK_SLOTS.equipo)]
}

/** Default bars for a side. */
export function defaultBarsForSide(side: Side): RedactionBar[] {
  return side === 'front' ? defaultBarsForFront() : defaultBarsForBack()
}