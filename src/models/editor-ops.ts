import type { CropResult, DetectedField, RedactionBar, Side, WatermarkState } from './types'
import { WATERMARK_FONT_MAX, WATERMARK_FONT_MIN, WATERMARK_FONT_STEP } from './constants'
import { defaultBarsForSide } from './defaults'

/**
 * Pure bar/watermark/suggestion operations (F-01, F-05): the behavior that
 * used to live inline in editor-state's actions, expressed over values
 * instead of module signals so it is testable without the store. The
 * store's actions delegate here and only own signal updates.
 */

export function makeBarId(): string {
  return `bar-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

/** Build the OCR bar for a suggestion, normalized by the corrected canvas. */
export function barFromField(field: DetectedField, crop: CropResult): RedactionBar {
  const xs = field.box.map((p) => p.x)
  const ys = field.box.map((p) => p.y)
  return {
    id: makeBarId(),
    side: field.side,
    x: Math.min(...xs) / crop.width,
    y: Math.min(...ys) / crop.height,
    w: (Math.max(...xs) - Math.min(...xs)) / crop.width,
    h: (Math.max(...ys) - Math.min(...ys)) / crop.height,
    source: 'ocr',
  }
}

export function withBar(bars: RedactionBar[], bar: RedactionBar): RedactionBar[] {
  return [...bars, bar]
}

function overlapArea(a: RedactionBar, b: RedactionBar): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

function isUntouchedDefault(bar: RedactionBar, defaults: RedactionBar[]): boolean {
  if (bar.source !== 'default') return false
  const slot = defaults.find((d) => d.id === bar.id)
  return slot !== undefined && bar.x === slot.x && bar.y === slot.y && bar.w === slot.w && bar.h === slot.h
}

/** True when `candidate` covers at least half of the smaller of the two rects. */
function coversMostOf(candidate: RedactionBar, slot: RedactionBar): boolean {
  return overlapArea(candidate, slot) >= 0.5 * Math.min(candidate.w * candidate.h, slot.w * slot.h)
}

/**
 * Margin added around an accepted OCR box (~3–5 px on a corrected
 * card). OCR boxes land a few pixels inside the true ink, so the raw
 * box would leave ink peeking above/around the bar.
 */
const OCR_BAR_PAD = 0.005

/**
 * Upward shift of the whole union rect (~5 px on a corrected card).
 * The slot top sits only ~3 px above the measured ink, and on real
 * cards the value sits a bit higher than the sample the slot was
 * measured from — a bar at the slot top still leaves the top of the
 * value peeking above it. The rect is translated, not grown: the
 * height stays the union height and the bottom moves up with the top.
 */
const OCR_BAR_SHIFT_UP = 0.008

/**
 * An OCR top this far above the slot top (or more) is a box that
 * merged the printed label above the value, not a value shifted up:
 * front label ink sits ~0.02 above the slot top on the sample card,
 * a shifted value only a few thousandths.
 */
const FRONT_LABEL_MERGE_GAP = 0.01

/**
 * Union of an accepted OCR box (grown by OCR_BAR_PAD) and its slot,
 * with the label-side edge pinned to the slot boundary, then the
 * whole rect shifted up by OCR_BAR_SHIFT_UP (front: further up to
 * a padded OCR top that sits just above the slot — see below).
 * The slot is already padded ~3 px past the ink, so pinning there
 * both trims a box that merged the label into the value (front
 * labels sit above their values; the back EQUIPO label sits left
 * of its numeric value — see defaults.ts) and keeps the bar
 * value-only. Taking the union — not just the padded OCR box —
 * matters on the other edges: OCR boxes can land well inside the
 * ink (a missed character, a box shorter than the value), and a
 * pad of a few pixels cannot cover that gap. An accepted bar must
 * never cover less than the default it replaces, or accepting OCR
 * would un-cover part of the value.
 */
function coverSlotAndOcrBox(bar: RedactionBar, slot: RedactionBar, side: Side): RedactionBar {
  const left = Math.max(0, Math.min(slot.x, bar.x - OCR_BAR_PAD))
  const top = Math.max(0, Math.min(slot.y, bar.y - OCR_BAR_PAD))
  const right = Math.min(1, Math.max(slot.x + slot.w, bar.x + bar.w + OCR_BAR_PAD))
  const bottom = Math.min(1, Math.max(slot.y + slot.h, bar.y + bar.h + OCR_BAR_PAD))
  if (side === 'back') {
    // The back label is to the left, not above, so the union top is
    // trusted as-is and the rect is simply shifted up.
    const shiftedTop = Math.max(0, top - OCR_BAR_SHIFT_UP)
    return { ...bar, x: slot.x, w: right - slot.x, y: shiftedTop, h: bottom - top }
  }
  // Front: a padded OCR top just above the slot is a value sitting
  // higher than the sample; shift up to it. A top reaching much
  // higher is the label merged into the box — keep the shifted
  // slot top so the label stays visible.
  const ocrTop = Math.max(0, bar.y - OCR_BAR_PAD)
  const shiftedSlotTop = Math.max(0, slot.y - OCR_BAR_SHIFT_UP)
  const shiftedTop = ocrTop < slot.y - FRONT_LABEL_MERGE_GAP ? shiftedSlotTop : Math.min(shiftedSlotTop, ocrTop)
  return { ...bar, x: left, w: right - left, y: shiftedTop, h: bottom - slot.y }
}

/**
 * Merge a completed OCR pass into the side's bars — but only for the
 * side's value slots (front: EMISIÓN, VALIDEZ, NUM SOPORTE; back:
 * EQUIPO, read via the rotated pass and mapped back into card space).
 * An OCR bar covering most of a canonical slot replaces that slot's
 * bar with the actual ink box (the hand-measured default is only a
 * geometry guess for an unseen card). Every other detected text —
 * names, DNI number, birth date, labels, MRZ — gets no rectangle.
 * Slots the user already moved are user-owned and never re-seeded.
 * Previous auto-applied OCR bars survive a re-run unless a new bar
 * claims the same slot, so a re-run never un-covers a value. An empty
 * OCR result leaves the bars exactly as they were — defaults still
 * guarantee coverage when OCR finds nothing.
 */
export function mergeOcrBars(
  current: RedactionBar[],
  ocrBars: RedactionBar[],
  side: Side,
): RedactionBar[] {
  if (ocrBars.length === 0) return current
  const defaults = defaultBarsForSide(side)
  const userOwnedSlots = new Set(
    current
      .filter((bar) => bar.source === 'default' && !isUntouchedDefault(bar, defaults))
      .map((bar) => bar.id),
  )
  const claimedSlots = new Set<string>()
  const accepted: RedactionBar[] = []
  for (const ocrBar of ocrBars) {
    for (const slot of defaults) {
      if (userOwnedSlots.has(slot.id) || claimedSlots.has(slot.id)) continue
      if (coversMostOf(ocrBar, slot)) {
        claimedSlots.add(slot.id)
        // OCR sometimes returns one box spanning the printed label plus
        // the value (e.g. the rotated pass reads EQUIPO and the number
        // as a single left-strip region), and boxes otherwise land
        // inside the ink. Union the padded box with the slot and pin
        // the label-side edge to the slot boundary so the bar stays
        // value-only and never covers less than the default it
        // replaces.
        accepted.push(coverSlotAndOcrBox(ocrBar, slot, side))
        break
      }
    }
  }
  const kept = current.filter((bar) => {
    if (bar.source === 'default') return !claimedSlots.has(bar.id)
    if (bar.source === 'ocr') {
      // A previous OCR bar for a slot a new bar just claimed is superseded;
      // one for an unclaimed slot still covers a value OCR missed now.
      return ![...claimedSlots].some((slotId) => {
        const slot = defaults.find((d) => d.id === slotId)!
        return coversMostOf(bar, slot)
      })
    }
    return true // manual bars always stay
  })
  return [...kept, ...accepted]
}

export function patchBar(
  bars: RedactionBar[],
  id: string,
  rect: { x: number; y: number; w: number; h: number },
): RedactionBar[] {
  return bars.map((bar) => (bar.id === id ? { ...bar, ...rect } : bar))
}

export function withoutBar(bars: RedactionBar[], id: string): RedactionBar[] {
  return bars.filter((bar) => bar.id !== id)
}

export function withoutSuggestion(suggestions: DetectedField[], id: string): DetectedField[] {
  return suggestions.filter((s) => s.id !== id)
}

/** One font-size step, clamped to the model bounds. */
export function stepWatermarkFontSize(current: number, dir: 1 | -1): number {
  const next = current + dir * WATERMARK_FONT_STEP
  return Math.min(WATERMARK_FONT_MAX, Math.max(WATERMARK_FONT_MIN, next))
}

export function patchWatermarkValue(
  watermark: WatermarkState,
  patch: Partial<WatermarkState>,
): WatermarkState {
  return { ...watermark, ...patch }
}

/** True when the side has user edits: non-default bars or watermark text. */
export function hasSideEditsFor(
  side: Side,
  sources: Record<Side, unknown>,
  bars: Record<Side, RedactionBar[]>,
  watermark: Record<Side, WatermarkState>,
): boolean {
  if (sources[side] === null || sources[side] === undefined) return false
  const current = bars[side]
  const defaults = defaultBarsForSide(side)
  const barsEdited =
    current.length !== defaults.length ||
    current.some(
      (b, i) =>
        b.x !== defaults[i].x || b.y !== defaults[i].y || b.w !== defaults[i].w || b.h !== defaults[i].h,
    )
  return barsEdited || watermark[side].text.trim() !== ''
}
