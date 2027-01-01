// Removes Vite's duplicate ORT wasm asset from dist/ after the build.
//
// Why the duplicate exists: the ORT core bundled into the OCR worker
// (onnxruntime-web dist) carries emscripten's standalone default
// `new URL("ort-wasm-simd-threaded.jsep.wasm", import.meta.url)`. Vite
// statically rewrites every such literal into an emitted, content-hashed
// asset, so dist/assets/ gains a second ~24 MiB copy of the same bytes.
//
// Why pruning is safe: that default is unreachable at runtime. Both code
// paths that reference it are guarded behind "no wasmPaths provided"
// (the nested-worker bootstrap default and the locateFile/directory
// fallback), and engine.ts always passes the absolute version-keyed
// ORT_WASM_BASE. Verified empirically: an OCR run fetches only
// /ort/<version>/ort-wasm-simd-threaded.jsep.{mjs,wasm} (the glue loaded
// from public/ resolves the wasm relative to itself). The SW precache
// never references the hashed copy either (F-23 glob keeps wasm out).
//
// The reference string stays in the worker bundle pointing at a now-missing
// URL; that is intentional and harmless — the branch cannot execute. If a
// future ORT ever makes it reachable, OCR fails loudly with a 404 on the
// hashed asset, which points straight back here.
//
// Guards: fails if the service worker precache references a file about to be
// removed, and fails if the version-keyed runtime copy (the one the app
// actually serves) is missing from dist/.
import { readdirSync, readFileSync, statSync, unlinkSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const distDir = join(root, 'dist')
const assetsDir = join(distDir, 'assets')

if (!existsSync(assetsDir)) {
  console.error('prune-ort-asset: dist/assets/ not found — run after vite build')
  process.exit(1)
}

// The runtime copy is the one the app serves; if it is missing the deploy is
// broken regardless of this prune, so fail loudly instead of silently.
const ortDir = join(distDir, 'ort')
if (!existsSync(ortDir)) {
  console.error('prune-ort-asset: dist/ort/ not found — public/ort/ was not copied')
  process.exit(1)
}
const [version] = readdirSync(ortDir)
const runtimePair = [
  join(ortDir, version, 'ort-wasm-simd-threaded.jsep.mjs'),
  join(ortDir, version, 'ort-wasm-simd-threaded.jsep.wasm'),
]
const missingRuntime = runtimePair.filter((f) => !existsSync(f))
if (missingRuntime.length > 0) {
  console.error(`prune-ort-asset: missing runtime ORT copy: ${missingRuntime.join(', ')}`)
  process.exit(1)
}

const pattern = /^ort-wasm-simd-threaded\.jsep-[A-Za-z0-9_-]+\.wasm$/
const dupes = readdirSync(assetsDir).filter((f) => pattern.test(f))

// Never prune something the precache manifest still points at.
const swPath = join(distDir, 'sw.js')
if (existsSync(swPath)) {
  const sw = readFileSync(swPath, 'utf-8')
  const referenced = dupes.filter((f) => sw.includes(f))
  if (referenced.length > 0) {
    console.error(
      `prune-ort-asset: sw.js precaches ${referenced.join(', ')} — remove it from globPatterns first`,
    )
    process.exit(1)
  }
}

if (dupes.length === 0) {
  console.log('prune-ort-asset: no duplicate ORT wasm asset in dist/assets/ (nothing to prune)')
  process.exit(0)
}

for (const file of dupes) {
  const bytes = statSync(join(assetsDir, file)).size
  unlinkSync(join(assetsDir, file))
  console.log(`prune-ort-asset: removed dist/assets/${file} (${(bytes / 1024 / 1024).toFixed(1)} MiB)`)
}