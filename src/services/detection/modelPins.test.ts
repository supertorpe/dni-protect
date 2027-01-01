import { describe, expect, it } from 'vitest'
import { SCANIC_ML_BASE_URL, SCANIC_ML_PINS } from './modelPins'

/**
 * SCANIC_ML_BASE_URL must stay ABSOLUTE: scanic's bundled onnxruntime-web
 * resolves the wasm glue via `new URL(glue, wasmPaths)` and hands the result
 * to a dynamic import that Vite's dev server rewrites to `<url>?import` for
 * any relative ("." or "/" prefixed) specifier — a request the server
 * rejects for public-dir files. An absolute URL survives the rewrite
 * untouched. A regression to a relative path re-breaks detection in dev.
 */
describe('SCANIC_ML_BASE_URL', () => {
  it('is an absolute URL (origin + path), not a relative path', () => {
    const parsed = new URL(SCANIC_ML_BASE_URL)
    expect(parsed.protocol).not.toBe('')
    // Absolute URLs always serialize with their origin; a bare "/scanic-ml/"
    // would throw here or lack the host part.
    expect(SCANIC_ML_BASE_URL).toMatch(/^[a-z][a-z0-9+.-]*:\/\//)
  })

  it('points at the self-hosted scanic-ml asset directory with a trailing slash', () => {
    // ORT concatenates the string prefix verbatim (`${prefix}${file}`), so
    // the trailing slash is load-bearing.
    expect(new URL(SCANIC_ML_BASE_URL).pathname.endsWith('/scanic-ml/')).toBe(true)
  })
})

describe('SCANIC_ML_PINS', () => {
  it('pins the model and both wasm glue files as sha-256 hex digests', () => {
    expect(Object.keys(SCANIC_ML_PINS).sort()).toEqual([
      'doccornernet_lean.ort',
      'ort-wasm-simd-threaded.mjs',
      'ort-wasm-simd-threaded.wasm',
    ])
    for (const digest of Object.values(SCANIC_ML_PINS)) {
      expect(digest).toMatch(/^[0-9a-f]{64}$/)
    }
  })
})