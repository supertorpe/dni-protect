/**
 * Minimal DOM shim for worker scope.
 *
 * @paddleocr/paddleocr-js's input adapter (`bitmapToSourceMat`) calls
 * `document.createElement('canvas')` unconditionally, which throws
 * "document is not defined" inside a worker. The SDK itself falls back to
 * `new OffscreenCanvas(1, 1)` when `document` is absent in other code
 * paths, and its OpenCV `imread` explicitly accepts OffscreenCanvas, so we
 * provide the same minimal shim here. Only canvas creation is needed on the
 * OCR path; anything else throws loudly rather than failing obscurely.
 *
 * imread additionally runs unguarded `img instanceof HTMLImageElement` /
 * `HTMLCanvasElement` checks, which throw ReferenceError when the globals
 * are absent. Defining inert dummy classes satisfies those checks: our
 * sources are ImageBitmap/OffscreenCanvas, never instances of the dummies,
 * and the SDK guards its own constructor checks with `typeof` first.
 *
 * The document shim also carries inert querySelector/querySelectorAll stubs:
 * in dev, Vite's client (the /@vite/client module) can enter the worker module graph —
 * dependency chunks containing a dynamic import() with a non-literal
 * specifier (ort.bundle.min via @paddleocr; scanic's wasm glue) get an
 * `injectQuery` helper import prepended by Vite's import analysis — and the
 * client probes the DOM at module scope behind a `"document" in globalThis`
 * guard, which this shim makes true. The stubs model "no node matches" (a
 * worker has no document nodes at all), so client evaluation survives.
 * Production builds contain no client import, so the stubs are inert there.
 *
 * No-op for the pieces that already exist (main thread, tests).
 */
const DUMMY_DOM_CONSTRUCTORS = ['HTMLImageElement', 'HTMLCanvasElement'] as const

let installed = false

export function isWorkerDomShimInstalled(): boolean {
  return installed
}

export function installWorkerDomShim(): void {
  // Set first: the flag means "install ran", regardless of which path below
  // it takes (main thread no-ops, worker installs).
  installed = true
  const g = globalThis as Record<string, unknown>
  for (const name of DUMMY_DOM_CONSTRUCTORS) {
    if (typeof g[name] === 'undefined') g[name] = class {}
  }
  if (typeof document !== 'undefined') return
  if (g.document) return
  g.document = {
    createElement(tag: string): unknown {
      if (tag === 'canvas') return new OffscreenCanvas(1, 1)
      throw new Error(`worker DOM shim: unsupported element <${tag}>`)
    },
    // Inert query probes — see the module docblock: the dev-only Vite client
    // queries for nodes that cannot exist in a worker.
    querySelector(_selector: string): null {
      return null
    },
    querySelectorAll(_selector: string): never[] {
      return []
    },
  }
}