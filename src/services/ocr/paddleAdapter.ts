import type { RawItem } from './engine'

/**
 * Adapter over the unstable 0.x paddleocr-js result shape (F-14): the SDK
 * returns `results[0]?.items` with poly as [[x, y], ...]. Everything
 * downstream consumes only `RawItem[]`, so any SDK shape drift is absorbed
 * (and unit-tested) here instead of leaking into the worker.
 */
export function normalizePredictResults(results: unknown): RawItem[] {
  if (!Array.isArray(results) || results.length === 0) return []
  const first: unknown = results[0]
  if (typeof first !== 'object' || first === null || !Array.isArray((first as { items?: unknown }).items)) {
    return []
  }
  const items: unknown[] = (first as { items: unknown[] }).items
  const out: RawItem[] = []
  for (const entry of items) {
    if (typeof entry !== 'object' || entry === null) continue
    const { text, score, poly } = entry as { text?: unknown; score?: unknown; poly?: unknown }
    if (typeof text !== 'string' || typeof score !== 'number' || !Number.isFinite(score) || !Array.isArray(poly)) {
      continue
    }
    const points: Array<[number, number]> = []
    let valid = true
    for (const p of poly) {
      if (
        !Array.isArray(p) ||
        p.length !== 2 ||
        typeof p[0] !== 'number' ||
        typeof p[1] !== 'number' ||
        !Number.isFinite(p[0]) ||
        !Number.isFinite(p[1])
      ) {
        valid = false
        break
      }
      points.push([p[0], p[1]])
    }
    if (valid) out.push({ text, score, poly: points })
  }
  return out
}
