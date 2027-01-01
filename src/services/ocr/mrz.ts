import type { Quad } from '../../models/types'

// No trailing \b: MRZ lines end in filler '<' (a non-word char), so a
// trailing boundary would truncate the match at the last letter/digit
// (spec §6.4: "trailing-\b bug fixed: match without trailing boundary").
export const MRZ_RE = /\b[A-Z0-9<]{25,}/i

/**
 * MRZ (TD3) decoding — spec §6.4: "decode DNI number, birth date, sex,
 * expiry, nationality from the MRZ lines as an extra suggestion source".
 *
 * TD3 line 2 layout (44 chars, 0-indexed):
 *   0–8 document number · 9 check · 10 optional · 11–13 nationality ·
 *   14–19 birth YYMMDD · 20 check · 21 sex · 22–27 expiry YYMMDD ·
 *   28 check · 29–41 personal number · 42 check · 43 composite check
 *
 * Check digits use the ICAO 9303 weights (7,3,1) over values 0–9 / A–Z=10–35
 * / '<'=0. A field whose check digit fails is dropped: the OCR likely
 * misread it, and the value regexes already suggest what the line really
 * says (sanity-check semantics, not replacement).
 */
export interface MrzSourceLine {
  text: string
  box: Quad | null
}

export interface MrzFields {
  documentNumber: string | null
  nationality: string | null
  /** ISO `YYYY-MM-DD`, century resolved (birth = past-oriented). */
  birthDate: string | null
  sex: 'M' | 'F' | null
  /** ISO `YYYY-MM-DD`, century resolved (expiry = future-oriented). */
  expiryDate: string | null
  /** Box of the MRZ line the fields were decoded from. */
  box: Quad | null
  /** Per-field check-digit results (for sanity-checking/skipping). */
  checks: { documentNumber: boolean; birthDate: boolean; expiryDate: boolean }
}

function mrzCharValue(c: string): number {
  if (c >= '0' && c <= '9') return c.charCodeAt(0) - 48
  if (c >= 'A' && c <= 'Z') return c.charCodeAt(0) - 55 // A=10 … Z=35
  return 0 // '<' and anything else
}

function mrzCheckDigit(s: string): number {
  const weights = [7, 3, 1]
  let sum = 0
  for (let i = 0; i < s.length; i++) sum += mrzCharValue(s[i]) * weights[i % 3]
  return sum % 10
}

/** YYMMDD → ISO date; century resolved by orientation ('birth' past, 'expiry' future). */
function resolveMrzDate(
  yymmdd: string,
  orientation: 'birth' | 'expiry',
  nowYear: number,
): string | null {
  if (!/^\d{6}$/.test(yymmdd)) return null
  const yy = Number(yymmdd.slice(0, 2))
  const mm = yymmdd.slice(2, 4)
  const dd = yymmdd.slice(4, 6)
  if (mm < '01' || mm > '12' || dd < '01' || dd > '31') return null
  const candidates = [1900 + yy, 2000 + yy, 2100 + yy]
  let year: number
  if (orientation === 'birth') {
    // Latest candidate that is not in the future.
    year = candidates.filter((y) => y <= nowYear).pop() ?? 2000 + yy
  } else {
    // Earliest candidate that is not in the past.
    year = candidates.find((y) => y >= nowYear) ?? 2000 + yy
  }
  return `${year}-${mm}-${dd}`
}

export function decodeMrz(lines: MrzSourceLine[], nowYear = new Date().getFullYear()): MrzFields | null {
  // TD3 line 2 candidate: long MRZ run whose document-number region is
  // digit-heavy (line 1 starts with "P<" and is name-dominated).
  let chosen: MrzSourceLine | null = null
  for (const line of lines) {
    const cleaned = line.text.replace(/\s/g, '').toUpperCase()
    if (cleaned.length < 30) continue
    if (!MRZ_RE.test(cleaned)) continue
    const docRegion = cleaned.slice(0, 9)
    if (/\d/.test(docRegion)) {
      chosen = { text: cleaned, box: line.box }
      break
    }
  }
  if (!chosen) return null

  const l2 = chosen.text.padEnd(44, '<').slice(0, 44)
  const docNumRaw = l2.slice(0, 9)
  const docCheck = l2[9]
  const nationality = l2.slice(11, 14).replace(/<+$/, '') || null
  const birthRaw = l2.slice(14, 20)
  const birthCheck = l2[20]
  const sexChar = l2[21]
  const expiryRaw = l2.slice(22, 28)
  const expiryCheck = l2[28]

  const docNum = docNumRaw.replace(/<+$/, '') || null
  const checks = {
    documentNumber: docNum !== null && mrzCheckDigit(docNumRaw) === Number(docCheck),
    birthDate: /^\d{6}$/.test(birthRaw) && mrzCheckDigit(birthRaw) === Number(birthCheck),
    expiryDate: /^\d{6}$/.test(expiryRaw) && mrzCheckDigit(expiryRaw) === Number(expiryCheck),
  }

  return {
    documentNumber: checks.documentNumber ? docNum : null,
    nationality: nationality && /^[A-Z]{3}$/.test(nationality) ? nationality : null,
    birthDate: checks.birthDate ? resolveMrzDate(birthRaw, 'birth', nowYear) : null,
    sex: sexChar === 'M' || sexChar === 'F' ? sexChar : null,
    expiryDate: checks.expiryDate ? resolveMrzDate(expiryRaw, 'expiry', nowYear) : null,
    box: chosen.box,
    checks,
  }
}
