/**
 * Supply-chain pins for the scanic ML detector assets (scanic-ml@0.2.0),
 * self-hosted under public/scanic-ml/ so detection adds no third-party egress.
 * Digests computed from the jsDelivr upstream copies (sizes verified against
 * the jsDelivr package listing).
 *
 * The base URL is ABSOLUTE (origin + path). scanic's bundled
 * onnxruntime-web resolves its wasm glue as `new URL(glueFile, wasmPaths)` /
 * `wasmPaths + glueFile` and hands the result to a dynamic import that
 * Vite's dev import-analysis rewrites to `<url>?import` for any relative
 * (".", "/" prefixed) specifier — which the server rejects for public-dir
 * files ("should not be imported from source code"). An absolute URL is
 * left untouched by that rewrite, so the glue is fetched as a plain module.
 *
 * Built from `self.location.origin` rather than `new URL('/scanic-ml/',
 * import.meta.url)`: Vite's asset-import transform rewrites the
 * `new URL('<literal>', import.meta.url)` idiom into an `/@fs/...` route
 * (verified: the served module becomes `new URL("/@fs/scanic-ml", ...)`),
 * which is NOT where public-dir files are served. `self.location` exists in
 * both the main window and module workers (DedicatedWorkerGlobalScope).
 */
export const SCANIC_ML_BASE_URL = `${self.location.origin}/scanic-ml/`

export const SCANIC_ML_PINS: Record<string, string> = {
  'doccornernet_lean.ort':
    '732eb8d02d83cc63efb3f9467f01e0c458205a89b2547de3870bc6db1a80c8b3',
  'ort-wasm-simd-threaded.mjs':
    'd6841aca121bba413020e1de9009c9e557cc8b424cc4b5d3ebfd8c5e0fec4fce',
  'ort-wasm-simd-threaded.wasm':
    '8acb4d26fe0537379e83478e52b20e681035ca70a3eca45f2a147c19e1241f87',
}