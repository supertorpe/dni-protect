import type { Quad, Side } from '../../models/types'
import { CONFIDENCE_FLOOR } from '../../models/constants'
import type { RawItem } from './engine'
import { matchLabel } from './labelMatching'
import { MRZ_RE } from './mrz'

// Label matching and MRZ decoding live in their own modules; re-exported
// here so existing importers of this module keep working.
export { levenshtein, normalizeLabel, matchLabel } from './labelMatching'
export { decodeMrz, type MrzSourceLine, type MrzFields } from './mrz'

/** DNI letter checksum alphabet. */
const DNI_LETTERS = 'TRWAGMYFPDXBNJZSQVHLCKET'
const DNI_RE = new RegExp(`\\b\\d{8}[${DNI_LETTERS}]\\b`)
const DATE_RE = /\b\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{4}\b|\b\d{2}\s\d{2}\s\d{4}\b/
const LONGNUM_RE = /\b\d{6,14}\b/
const CONTEXT_WORDS = [
  'APELLIDO',
  'NOMBRE',
  'DNI',
  'SOPORTE',
  'CAN',
  'FECHA',
  'CADUCIDAD',
  'VALIDEZ',
  'NACIMIENTO',
  'EXPEDIC',
  'FIRMA',
  'NUM',
]

export interface ClassifiedRecord {
  text: string
  score: number
  box: Quad | null
  /** Canonical label this record fuzzy-matched, if any (spec §6.4). */
  matchedLabel?: string
}

export interface ClassifiedFields {
  dniNumber: ClassifiedRecord[]
  mrz: ClassifiedRecord[]
  dates: ClassifiedRecord[]
  longNums: ClassifiedRecord[]
  contextHits: ClassifiedRecord[]
  all: ClassifiedRecord[]
}

/**
 * Classify OCR items into semantic fields.
 *
 * Confidence floor: items with score < 0.5 are dropped before classification
 * (POC evidence: hallucinated glyphs scored ≤ 0.37).
 *
 * Field mapping for suggestions:
 * - front → EMISIÓN (date near "EXPEDIC"/"FECHA" context or first date),
 *   VALIDEZ (date near "CADUCIDAD"/"VALIDEZ"), NUM SOPORTE (long num near "SOPORTE")
 * - back → EQUIPO (the 6–14-digit long num found on the rotated pass —
 *   vertical text on the back's left edge)
 */
export function classifyItems(items: RawItem[], side: Side): ClassifiedFields {
  const out: ClassifiedFields = {
    dniNumber: [],
    mrz: [],
    dates: [],
    longNums: [],
    contextHits: [],
    all: [],
  }

  for (const it of items) {
    // Confidence floor: drop hallucinated/uncertain glyphs.
    if (it.score < CONFIDENCE_FLOOR) continue

    const t = (it.text || '').trim()
    if (!t) continue

    // Convert poly (array of [x,y]) to axis-aligned bounding quad.
    let box: Quad | null = null
    if (it.poly && it.poly.length >= 2) {
      const xs = it.poly.map((p) => p[0])
      const ys = it.poly.map((p) => p[1])
      const x0 = Math.min(...xs)
      const y0 = Math.min(...ys)
      const x1 = Math.max(...xs)
      const y1 = Math.max(...ys)
      box = [
        { x: x0, y: y0 },
        { x: x1, y: y0 },
        { x: x1, y: y1 },
        { x: x0, y: y1 },
      ]
    }

    const rec: ClassifiedRecord = { text: t, score: it.score, box }
    // Fuzzy label match against the per-side vocabulary (spec §6.4): the
    // canonical label becomes the suggestion's label, typo-tolerant.
    const matched = matchLabel(t, side)
    if (matched) rec.matchedLabel = matched
    out.all.push(rec)

    const textNoSpace = t.replace(/\s/g, '')

    // Classify (first match wins).
    if (DNI_RE.test(textNoSpace)) {
      out.dniNumber.push(rec)
    } else if (MRZ_RE.test(t)) {
      out.mrz.push(rec)
    } else if (DATE_RE.test(t)) {
      out.dates.push(rec)
    } else if (LONGNUM_RE.test(textNoSpace)) {
      out.longNums.push(rec)
    }

    // Context words (can overlap with other classifications).
    if (CONTEXT_WORDS.some((w) => t.toUpperCase().includes(w))) {
      out.contextHits.push(rec)
    }
  }

  return out
}