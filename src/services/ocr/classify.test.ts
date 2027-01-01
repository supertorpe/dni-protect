import { describe, expect, it } from 'vitest'
import { classifyItems, levenshtein, normalizeLabel, matchLabel, decodeMrz } from './classify'
import type { RawItem } from './engine'

function item(text: string, score = 0.9, poly?: [number, number][]): RawItem {
  return { text, score, poly: poly ?? [[0, 0], [100, 0], [100, 20], [0, 20]] }
}

describe('classifyItems', () => {
  it('detects a DNI number at full confidence', () => {
    const result = classifyItems([item('99999999R', 1.0)], 'front')
    expect(result.dniNumber).toHaveLength(1)
    expect(result.dniNumber[0].text).toBe('99999999R')
    expect(result.dniNumber[0].score).toBe(1.0)
  })

  it('drops items with score below 0.5', () => {
    const result = classifyItems(
      [item('99999999R', 0.3), item('99999998T', 0.9)],
      'front',
    )
    expect(result.dniNumber).toHaveLength(1)
    expect(result.all).toHaveLength(1)
  })

  it('keeps items at exactly the 0.5 confidence floor', () => {
    const result = classifyItems([item('99999999R', 0.5)], 'front')
    expect(result.dniNumber).toHaveLength(1)
    expect(result.all).toHaveLength(1)
  })

  it('drops items just below the 0.5 confidence floor', () => {
    const result = classifyItems([item('99999999R', 0.49)], 'front')
    expect(result.dniNumber).toHaveLength(0)
    expect(result.all).toHaveLength(0)
  })

  it('classifies MRZ lines', () => {
    // TD3 MRZ: 2×44 chars, ends with check digits (no trailing <).
    const mrzLine = 'P<ESPOLOPEZ<<ANA<MARIA<<<<<<<<<<<<<<<8001014F3106028ESP'
    const result = classifyItems([item(mrzLine, 0.95)], 'back')
    expect(result.mrz).toHaveLength(1)
    expect(result.mrz[0].text).toBe(mrzLine)
  })

  it('classifies dates', () => {
    const result = classifyItems([item('15/03/1985', 0.9)], 'front')
    expect(result.dates).toHaveLength(1)
  })

  it('classifies long numbers (6-14 digits)', () => {
    const result = classifyItems([item('28391A6DK', 0.9)], 'back')
    // '28391A6DK' has a letter, so it won't match LONGNUM_RE (digits only).
    // But '283916' would match.
    expect(result.longNums).toHaveLength(0)
    const result2 = classifyItems([item('283916', 0.9)], 'back')
    expect(result2.longNums).toHaveLength(1)
  })

  it('attaches context words', () => {
    const result = classifyItems([item('CADUCIDAD', 0.85)], 'front')
    expect(result.contextHits).toHaveLength(1)
    expect(result.contextHits[0].text).toBe('CADUCIDAD')
  })

  it('builds a bounding quad from poly', () => {
    const poly: [number, number][] = [[10, 20], [110, 20], [110, 50], [10, 50]]
    const result = classifyItems([item('test', 0.9, poly)], 'front')
    expect(result.all[0].box).toEqual([
      { x: 10, y: 20 },
      { x: 110, y: 20 },
      { x: 110, y: 50 },
      { x: 10, y: 50 },
    ])
  })

  it('returns empty buckets for empty input', () => {
    const result = classifyItems([], 'front')
    expect(result.dniNumber).toHaveLength(0)
    expect(result.mrz).toHaveLength(0)
    expect(result.dates).toHaveLength(0)
    expect(result.longNums).toHaveLength(0)
    expect(result.contextHits).toHaveLength(0)
    expect(result.all).toHaveLength(0)
  })
})

describe('levenshtein', () => {
  it('computes edit distance', () => {
    expect(levenshtein('kitten', 'sitting')).toBe(3)
    expect(levenshtein('', 'abc')).toBe(3)
    expect(levenshtein('abc', '')).toBe(3)
    expect(levenshtein('same', 'same')).toBe(0)
    expect(levenshtein('SOPOATA', 'SOPORTE')).toBe(2)
  })
})

describe('normalizeLabel', () => {
  it('uppercases, strips accents and punctuation, collapses whitespace', () => {
    expect(normalizeLabel('  fecha  de  nacimiento ')).toBe('FECHA DE NACIMIENTO')
    expect(normalizeLabel('Emisión')).toBe('EMISION')
    expect(normalizeLabel('NUM. SOPORTE')).toBe('NUM SOPORTE')
  })
})

describe('matchLabel', () => {
  it('matches an exact label', () => {
    expect(matchLabel('VALIDEZ', 'front')).toBe('VALIDEZ')
    expect(matchLabel('NUM SOPORTE', 'back')).toBe('NUM SOPORTE')
  })

  it('tolerates the POC typos (Levenshtein ≤ 2, per side)', () => {
    // POC-confirmed OCR typos on Spanish DNI labels.
    expect(matchLabel('VAUDEZ', 'front')).toBe('VALIDEZ')
    expect(matchLabel('NACIMENTO', 'front')).toBe('FECHA DE NACIMIENTO')
    expect(matchLabel('SOPOATA', 'front')).toBe('NUM SOPORTE')
  })

  it('matches word-level for multi-word labels', () => {
    // "NUM SOPOATA" → word-level fuzzy on SOPOATA vs SOPORTE.
    expect(matchLabel('NUM SOPOATA', 'front')).toBe('NUM SOPORTE')
  })

  it('does not match a random word', () => {
    expect(matchLabel('COCHE', 'front')).toBeNull()
  })

  it('does not match short text (too noisy)', () => {
    expect(matchLabel('OK', 'front')).toBeNull()
    expect(matchLabel('M', 'front')).toBeNull()
  })

  it('normalizes accents before comparing', () => {
    expect(matchLabel('EMISSION', 'front')).toBe('EMISIÓN')
    expect(matchLabel('emisión', 'front')).toBe('EMISIÓN')
  })

  it('uses the per-side vocabulary', () => {
    // EQUIPO only exists on the back; NUM SOPORTE on both.
    expect(matchLabel('EQUIPO', 'back')).toBe('EQUIPO')
    expect(matchLabel('EQUIPO', 'front')).toBeNull()
  })

  it('attaches matchedLabel to classified records', () => {
    const result = classifyItems([item('VAUDEZ', 0.9)], 'front')
    expect(result.all[0].matchedLabel).toBe('VALIDEZ')
  })
})

describe('decodeMrz', () => {
  // TD3 line 2 (44 chars): doc number 8 chars + check, optional filler,
  // nationality, birth YYMMDD + check, sex, expiry YYMMDD + check,
  // personal number + check, composite check. Check digits computed with
  // the ICAO 9303 weights (7,3,1).
  const GOOD_LINE2 = 'L856315C21<ESP8501019M3001019ESP123456789049'

  it('decodes document number, nationality, birth, sex and expiry', () => {
    const decoded = decodeMrz([{ text: GOOD_LINE2, box: null }], 2026)
    expect(decoded).not.toBeNull()
    expect(decoded!.documentNumber).toBe('L856315C2')
    expect(decoded!.nationality).toBe('ESP')
    expect(decoded!.sex).toBe('M')
    expect(decoded!.birthDate).toBe('1985-01-01')
    expect(decoded!.expiryDate).toBe('2030-01-01')
    expect(decoded!.checks).toEqual({
      documentNumber: true,
      birthDate: true,
      expiryDate: true,
    })
  })

  it('drops fields whose check digit fails (misread line)', () => {
    // Corrupt the birth-date check digit (position 20): '9' → '0'.
    const bad = GOOD_LINE2.slice(0, 20) + '0' + GOOD_LINE2.slice(21)
    const decoded = decodeMrz([{ text: bad, box: null }], 2026)
    expect(decoded).not.toBeNull()
    expect(decoded!.documentNumber).toBe('L856315C2')
    expect(decoded!.birthDate).toBeNull()
    expect(decoded!.expiryDate).toBe('2030-01-01')
  })

  it('picks the line whose document-number region is digit-heavy', () => {
    const line1 = 'P<ESPOLOPEZ<<ANA<MARIA<<<<<<<<<<<<<<<'
    const decoded = decodeMrz(
      [{ text: line1, box: null }, { text: GOOD_LINE2, box: null }],
      2026,
    )
    expect(decoded).not.toBeNull()
    expect(decoded!.documentNumber).toBe('L856315C2')
  })

  it('returns null when no MRZ-looking line is present', () => {
    expect(decodeMrz([{ text: 'not an mrz', box: null }], 2026)).toBeNull()
    expect(decodeMrz([], 2026)).toBeNull()
  })

  it('resolves the birth century to the past and expiry to the future', () => {
    // Birth yy=80 → 1980 (not 2080); expiry yy=31 → 2031 (not 2131).
    const line = 'X123456785<ESP8001014F3101012ESP123456789048'
    const decoded = decodeMrz([{ text: line, box: null }], 2026)
    expect(decoded).not.toBeNull()
    expect(decoded!.birthDate).toBe('1980-01-01')
    expect(decoded!.expiryDate).toBe('2031-01-01')
    expect(decoded!.sex).toBe('F')
  })

  it('carries the box of the source line', () => {
    const box = [
      { x: 1, y: 2 },
      { x: 3, y: 4 },
      { x: 5, y: 6 },
      { x: 7, y: 8 },
    ]
    const decoded = decodeMrz([{ text: GOOD_LINE2, box: box as never }], 2026)
    expect(decoded!.box).toBe(box)
  })
})