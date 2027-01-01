import type { Side } from '../../models/types'

/**
 * Per-side label vocabulary for fuzzy label matching (spec §6.4). OCR reads
 * field labels with typos (POC-confirmed: `SOPOATA`→`SOPORTE`,
 * `VAUDEZ`→`VALIDEZ`, `NACIMENTO`→`NACIMIENTO`); Levenshtein ≤2 against
 * these canonical labels maps them back.
 */
const LABEL_VOCAB: Record<Side, string[]> = {
  front: [
    'APELLIDOS',
    'NOMBRE',
    'NACIONALIDAD',
    'FECHA DE NACIMIENTO',
    'SEXO',
    'EMISIÓN',
    'VALIDEZ',
    'NUM SOPORTE',
  ],
  back: [
    'DOMICILIO',
    'LUGAR DE NACIMIENTO',
    'HIJO/A DE',
    'EQUIPO',
    'CAN',
    'FIRMA',
    'FECHA DE CADUCIDAD',
    'NUM SOPORTE',
  ],
}

/** Levenshtein edit distance (iterative DP, two rows). */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  let curr = new Array<number>(b.length + 1)
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
    }
    ;[prev, curr] = [curr, prev]
  }
  return prev[b.length]
}

/** Uppercase, strip accents and punctuation, collapse whitespace. */
export function normalizeLabel(s: string): string {
  return s
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Fuzzy-match an OCR label against the per-side vocabulary (spec §6.4).
 * Returns the canonical label, or null. Whole-string comparison first, then
 * word-level: any text token of ≥4 chars within Levenshtein ≤2 of any label
 * token of ≥4 chars matches (handles "NUM SOPOATA" → "NUM SOPORTE").
 */
export function matchLabel(text: string, side: Side): string | null {
  const norm = normalizeLabel(text)
  if (!norm) return null

  const vocab = LABEL_VOCAB[side]
  // Exact, then whole-string fuzzy (guard short labels from noise).
  for (const label of vocab) {
    const ln = normalizeLabel(label)
    if (norm === ln) return label
  }
  if (Math.min(norm.length, 4) >= 4) {
    for (const label of vocab) {
      const ln = normalizeLabel(label)
      if (ln.length >= 4 && levenshtein(norm, ln) <= 2) return label
    }
  }
  // Word-level fuzzy.
  const textTokens = norm.split(' ')
  for (const label of vocab) {
    const labelTokens = normalizeLabel(label).split(' ')
    for (const tt of textTokens) {
      if (tt.length < 4) continue
      for (const lt of labelTokens) {
        if (lt.length < 4) continue
        if (levenshtein(tt, lt) <= 2) return label
      }
    }
  }
  return null
}
