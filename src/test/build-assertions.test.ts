import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { MODEL_PINS, TINY_MODELS, SMALL_MODELS, BOS_ORIGIN } from '../services/ocr/modelPins'
import { SCANIC_ML_PINS } from '../services/detection/modelPins'

const root = join(__dirname, '../..')

describe('build assertions', () => {
  it('public/ort/ contains exactly the jsep glue pair the ORT web entry loads', () => {
    const ortDir = join(root, 'public', 'ort')
    // Mechanical adaptation to the version-keyed layout (F-07): the pair now
    // lives under public/ort/<version>/; the assertion itself is unchanged.
    const [version] = readdirSync(ortDir)
    const files = readdirSync(join(ortDir, version)).sort()
    expect(files).toEqual(['ort-wasm-simd-threaded.jsep.mjs', 'ort-wasm-simd-threaded.jsep.wasm'])
  })

  it('no public/ asset exceeds the 25 MiB Cloudflare Pages per-file limit', () => {
    const limit = 25 * 1024 * 1024
    const publicDir = join(root, 'public')
    const offenders: string[] = []
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (readFileSync(full).byteLength > limit) offenders.push(full)
      }
    }
    walk(publicDir)
    expect(offenders, `over 25 MiB: ${offenders.join(', ')}`).toEqual([])
  })

  it('public/_headers CSP contains required origins', () => {
    const headersPath = join(root, 'public', '_headers')
    const content = readFileSync(headersPath, 'utf-8')

    expect(content).toContain(BOS_ORIGIN)
    // No wildcard subdomain: the only Baidu BOS host actually fetched is
    // the pinned one, so connect-src names it exactly.
    expect(content).not.toContain('*.bcebos.com')
    expect(content).toContain('https://huggingface.co')
    expect(content).toContain('blob:')
    expect(content).toContain('Cross-Origin-Embedder-Policy: credentialless')

    // Verify blob: appears in img-src and worker-src (not connect-src — blob: is for resources, not fetch).
    const cspMatch = content.match(/Content-Security-Policy:\s*(.+)/)
    expect(cspMatch).toBeTruthy()
    const csp = cspMatch![1]
    expect(csp).toMatch(/img-src[^;]*blob:/)
    expect(csp).toMatch(/worker-src[^;]*blob:/)
  })

  it('vite.config.ts mirrors the production headers in dev and preview', () => {
    const content = readFileSync(join(root, 'vite.config.ts'), 'utf-8')
    expect(content).toContain("frame-ancestors 'none'")
    expect(content).toMatch(/server:\s*\{[^}]*headers:\s*securityHeaders/s)
    expect(content).toMatch(/preview:\s*\{[^}]*headers:\s*securityHeaders/s)
  })

  it('CSP script-src allows unsafe-eval for the OCR/WASM runtime', () => {
    // paddleocr-js builds Error subclasses with `new Function` and the
    // onnxruntime/scanic glue instantiates WebAssembly — both are blocked
    // by script-src without 'unsafe-eval' (EvalError / CompileError in
    // the console, OCR falling back to manual bars). Dev/preview and
    // production must stay in lockstep.
    for (const path of [join(root, 'public', '_headers'), join(root, 'vite.config.ts')]) {
      const content = readFileSync(path, 'utf-8')
      const cspMatch = content.match(/['"]?Content-Security-Policy['"]?\s*:\s*(.+)/)
      expect(cspMatch, `${path} has no CSP`).toBeTruthy()
      expect(cspMatch![1]).toMatch(/script-src[^;]*'unsafe-eval'/)
      expect(cspMatch![1]).toMatch(/script-src[^;]*'wasm-unsafe-eval'/)
      // The OCR SDK loads the verified model tars via fetch(blob:…), which
      // connect-src governs — without blob: the fetch is refused and OCR
      // fails with a bare "Failed to fetch".
      expect(cspMatch![1]).toMatch(/connect-src[^;]*blob:/)
      // The ORT WASM glue fetches the wasm engine as a data: URL (base64);
      // without data: in connect-src the engine load is blocked by CSP in
      // the OCR worker (browser console: "violates the following Content
      // Security Policy directive: connect-src").
      expect(cspMatch![1]).toMatch(/connect-src[^;]*data:/)
    }
  })

  it('public/_headers CSP restricts framing and plugin/base injection', () => {
    const content = readFileSync(join(root, 'public', '_headers'), 'utf-8')
    const cspMatch = content.match(/Content-Security-Policy:\s*(.+)/)
    expect(cspMatch).toBeTruthy()
    const csp = cspMatch![1]
    expect(csp).toMatch(/frame-ancestors 'none'/)
    expect(csp).toMatch(/object-src 'none'/)
    expect(csp).toMatch(/base-uri 'self'/)
  })

  it('MODEL_PINS covers every model for both members', () => {
    const allModels = [...TINY_MODELS, ...SMALL_MODELS]
    for (const model of allModels) {
      const pins = MODEL_PINS[model]
      expect(pins, `${model} missing from MODEL_PINS`).toBeDefined()
      expect(Object.keys(pins).sort()).toEqual(['inference.onnx', 'inference.yml'])
    }
  })

  it('every digest matches /^[0-9a-f]{64}$/', () => {
    const hex64 = /^[0-9a-f]{64}$/
    for (const [model, members] of Object.entries(MODEL_PINS)) {
      for (const [file, digest] of Object.entries(members)) {
        expect(digest, `${model}/${file} digest invalid`).toMatch(hex64)
      }
    }
  })

  it('public/scanic-ml/ assets match their pins', () => {
    const dir = join(root, 'public', 'scanic-ml')
    for (const [file, pin] of Object.entries(SCANIC_ML_PINS)) {
      const bytes = readFileSync(join(dir, file))
      expect(createHash('sha256').update(bytes).digest('hex'), file).toBe(pin)
    }
  })

  it('engine.ts uses explicit model names when assets are overridden', () => {
    const enginePath = join(root, 'src', 'services', 'ocr', 'engine.ts')
    const source = readFileSync(enginePath, 'utf-8')

    // The SDK requires textDetectionModelName and textRecognitionModelName
    // whenever asset overrides are present. This is a regression guard.
    expect(source).toContain('textDetectionModelName')
    expect(source).toContain('textRecognitionModelName')
  })

  it('precache strategy keeps large ML assets runtime-fetched', () => {
    // F-23 guard: the scanic model and ORT wasm must never be swept into
    // the precache — they are fetched at runtime and cached on demand.
    // Pinning the glob keeps any caching fix from "solving" offline
    // detection by bloating the install bundle.
    const config = readFileSync(join(root, 'vite.config.ts'), 'utf-8')
    const globMatch = config.match(/globPatterns:\s*\[([^\]]*)\]/)
    expect(globMatch, 'globPatterns entry not found').toBeTruthy()
    expect(globMatch![1]).not.toContain('ort')
    expect(globMatch![1]).not.toContain('wasm')
  })

  it('scanic detection assets have a runtime cache entry', () => {
    // F-23 fix: the scanic model + wasm glue are fetched at runtime by the
    // detection worker; without a runtimeCaching entry nothing lands in
    // Cache Storage and offline auto-detection always degrades. The URLs
    // are not version-keyed, so the handler must be NetworkFirst — a
    // CacheFirst entry would serve stale bytes after a pin bump, which the
    // worker's hash check rejects with no retry.
    const config = readFileSync(join(root, 'vite.config.ts'), 'utf-8')
    // The urlPattern literal in vite.config.ts is /\/scanic-ml\/.../ — in a
    // JS string literal, \\ is one backslash.
    const entryStart = config.indexOf('urlPattern: /\\/scanic-ml')
    expect(entryStart, 'scanic-ml runtimeCaching entry not found').toBeGreaterThan(-1)
    const entryBlock = config.slice(entryStart, entryStart + 400)
    expect(entryBlock).toContain("handler: 'NetworkFirst'")
    expect(entryBlock).toContain("cacheName: 'scanic-ml'")
  })

  it('src/ contains no bare CDN ORT URLs or unpinned wasmPaths', () => {
    // F-20 safety net: the spec promises a build-time guard that fails if a
    // bare CDN ORT URL (jsdelivr/unpkg) or unpinned wasmPaths can leak into
    // the bundle. This pins the source-level half (always runnable); the
    // dist/ bundle scan arrives with the fix.
    const offenders: string[] = []
    // Assembled from fragments so this test file does not contain the
    // literals it scans for (it walks all of src/, including itself).
    const cdnHosts = ['cdn.jsdelivr.' + 'net', 'unpkg.' + 'com']
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (/\.(ts|tsx)$/.test(entry.name)) {
          const source = readFileSync(full, 'utf-8')
          if (cdnHosts.some((host) => source.includes(host))) {
            offenders.push(full)
          }
          // Every string-literal wasmPaths value must be self-hosted, never
          // an absolute CDN URL (identifier bases like ORT_WASM_BASE are the
          // pinned pattern and are not matched here).
          for (const m of source.matchAll(/wasmPaths:\s*(['"`])([^'"`]*)\1/g)) {
            if (/^https?:\/\//.test(m[2])) offenders.push(`${full}: wasmPaths ${m[2]}`)
          }
        }
      }
    }
    walk(join(root, 'src'))
    expect(offenders).toEqual([])
  })

  it('dist/ carries no duplicate ORT wasm asset (pruned post-build)', () => {
    // Vite emits a hashed second copy of the ORT wasm into dist/assets/ from
    // the bundle's `new URL(..., import.meta.url)` default; the prune script
    // (scripts/prune-ort-asset.mjs, chained after vite build) removes it
    // because the runtime never fetches it. Only assert when a build exists.
    const distDir = join(root, 'dist')
    if (!existsSync(distDir)) return
    const assetsDir = join(distDir, 'assets')
    if (!existsSync(assetsDir)) return
    const dupes = readdirSync(assetsDir).filter(
      (f) => f.startsWith('ort-wasm-simd-threaded.jsep-') && f.endsWith('.wasm'),
    )
    expect(dupes, `duplicate ORT wasm still shipped: ${dupes.join(', ')}`).toEqual([])
  })

  it('the built bundle ships the pinned wasm bases and no bare CDN ORT URLs', () => {
    // F-20 fix: the spec-promised build-time guard. The source-level half
    // (src/ scan above) runs always; this half scans the build output and
    // only runs when a build exists — fresh checkouts run tests before
    // building, so a missing dist/ is not a failure.
    const distDir = join(root, 'dist')
    if (!existsSync(distDir)) return

    const textFiles: string[] = []
    const collect = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) collect(full)
        else if (/\.(js|mjs|css|html)$/.test(entry.name)) textFiles.push(full)
      }
    }
    collect(distDir)

    // Negative: a VERSION-LESS CDN URL for the ORT dependency is a bare,
    // unpinned reference — the leak the spec forbids. Vendor code may carry
    // version-pinned fallback defaults (onnxruntime-web@X.Y.Z/dist/); those
    // are unreachable because engine.ts always passes an explicit
    // wasmPaths, so only the version-less form is an offender.
    const bareCdn = /(?:cdn\.jsdelivr\.net\/npm|unpkg\.com)\/onnxruntime-web(?!@)/
    const offenders = textFiles.filter((f) => bareCdn.test(readFileSync(f, 'utf-8')))
    expect(offenders, `bare CDN ORT URL in: ${offenders.join(', ')}`).toEqual([])

    // Positive: the pinned overrides shipped. The OCR worker must carry the
    // version-keyed self-hosted ORT base, the detection worker the
    // self-hosted scanic base — proving the explicit wasmPaths/assetBaseUrl
    // config (not a vendor CDN default) is what the bundle resolves to.
    const ocrWorker = textFiles.find((f) => f.includes('ocr.worker'))
    expect(ocrWorker, 'ocr.worker chunk not found in dist').toBeDefined()
    expect(readFileSync(ocrWorker!, 'utf-8')).toMatch(/\/ort\/\d+\.\d+\.\d+/)

    const detectionWorker = textFiles.find((f) => f.includes('document-detection.worker'))
    expect(detectionWorker, 'document-detection.worker chunk not found in dist').toBeDefined()
    expect(readFileSync(detectionWorker!, 'utf-8')).toContain('/scanic-ml/')
  })

  it('the OCR SDK is only dynamically imported (shim-ordering invariant)', () => {
    // F-28 safety net: installWorkerDomShim() must run before anything
    // evaluates @paddleocr/paddleocr-js — the SDK touches
    // document.createElement('canvas') and instanceof HTMLImageElement at
    // module/input-adapter time. A static import anywhere in the worker
    // graph would evaluate the SDK at module-load time, before the shim
    // runs; this failure class already regressed twice (2c4e21c, 1a390fa).
    const offenders: string[] = []
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (/\.(ts|tsx)$/.test(entry.name)) {
          const source = readFileSync(full, 'utf-8')
          const staticImport =
            /^\s*import\s+(?!type\s)(?:[\w*\s{},]*\s+from\s+)?['"]@paddleocr\/paddleocr-js['"]/m
          if (staticImport.test(source)) offenders.push(full)
        }
      }
    }
    walk(join(root, 'src'))
    expect(offenders, `static @paddleocr/paddleocr-js import in: ${offenders.join(', ')}`).toEqual([])

    const engineSrc = readFileSync(join(root, 'src', 'services', 'ocr', 'engine.ts'), 'utf-8')
    expect(engineSrc).toContain("await import('@paddleocr/paddleocr-js')")
    // F-13: the shim is installed by the engine module itself, so it runs
    // before any SDK evaluation no matter who imports the engine.
    expect(engineSrc).toContain('installWorkerDomShim()')
  })

  it('ORT wasm is served from a version-keyed directory matching the installed onnxruntime-web', () => {
    const ortDir = join(root, 'public', 'ort')
    const entries = readdirSync(ortDir)
    // A version-free /ort/ path lets the CacheFirst SW entry serve stale wasm
    // after an ORT bump: fresh glue paired with old wasm breaks OCR for up to
    // 30 days (F-07). The URL must pin the version.
    expect(entries.length).toBe(1)
    const version = entries[0]
    expect(version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(readdirSync(join(ortDir, version)).sort()).toEqual([
      'ort-wasm-simd-threaded.jsep.mjs',
      'ort-wasm-simd-threaded.jsep.wasm',
    ])

    const installed = JSON.parse(
      readFileSync(join(root, 'node_modules', 'onnxruntime-web', 'package.json'), 'utf-8'),
    ).version as string
    expect(version, `public/ort/ version directory != installed onnxruntime-web ${installed}`).toBe(
      installed,
    )

    const engineSrc = readFileSync(join(root, 'src', 'services', 'ocr', 'engine.ts'), 'utf-8')
    expect(engineSrc).not.toContain("wasmPaths: '/ort/'")
    expect(engineSrc).toContain('ORT_WASM_BASE')
  })

  it('CSP includes form-action none (DP-02 defense-in-depth)', () => {
    // No HTML form exists in the app today (audit-verified); form-action is
    // not covered by default-src, so pin it explicitly in both CSP sources.
    for (const path of [join(root, 'public', '_headers'), join(root, 'vite.config.ts')]) {
      const content = readFileSync(path, 'utf-8')
      const cspMatch = content.match(/['"]?Content-Security-Policy['"]?\s*:\s*(.+)/)
      expect(cspMatch, `${path} has no CSP`).toBeTruthy()
      expect(cspMatch![1], path).toMatch(/form-action 'none'/)
    }
  })

  it('form-action none is safe: no HTML form exists anywhere in the app', () => {
    // Contract pair with the pin above (spec §5): form-action 'none' blocks
    // every form submission, so the moment an HTML form lands in src/ or
    // index.html this must fail — forcing a conscious CSP re-decision
    // instead of a silently broken feature. (A test that deliberately adds
    // a form fixture must update the CSP in the same change.)
    // Literal assembled from fragments: this file walks all of src/,
    // including itself (same technique as the cdnHosts scan above).
    const formTag = ['<', 'form'].join('')
    const walk = (dir: string): string[] => {
      const hits: string[] = []
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) hits.push(...walk(full))
        else if (/\.(ts|tsx)$/.test(entry.name) && readFileSync(full, 'utf-8').includes(formTag))
          hits.push(full)
      }
      return hits
    }
    expect(walk(join(root, 'src'))).toEqual([])
    expect(readFileSync(join(root, 'index.html'), 'utf-8')).not.toContain(formTag)
  })

  it('offline caching routes and precache globs exist (DP-01)', () => {
    const config = readFileSync(join(root, 'vite.config.ts'), 'utf-8')
    // Unique cache names double as route pins (Workbox serializes them
    // verbatim into dist/sw.js — see the next assertion).
    expect(config).toContain("cacheName: 'worker-chunks'")
    expect(config).toContain("cacheName: 'ort-glue'")
    // favicon.ico and site.webmanifest were precache gaps (audit T-10).
    expect(config).toContain("'favicon.ico'")
    expect(config).toContain("'site.webmanifest'")
  })

  it('dist/sw.js registers the offline routes post-build', () => {
    const swPath = join(root, 'dist', 'sw.js')
    if (!existsSync(swPath)) return // fresh checkouts skip until build
    const sw = readFileSync(swPath, 'utf-8')
    expect(sw).toContain('worker-chunks')
    expect(sw).toContain('ort-glue')
    expect(sw).toContain('favicon.ico')
    expect(sw).toContain('site.webmanifest')
  })

  it('dist external hosts exactly match the pinned allowlist (egress surface)', () => {
    // Exact set, not a subset: a NEW host (benign or not) must fail here so
    // the egress surface changes only by conscious edit of this list.
    // jsdelivr appears solely as CSP-blocked vendor fallback defaults
    // (audit DP-05); bit.ly is Workbox's console.warn help text inside
    // workbox-3a3a58c4.js (never requested); purl.org and
    // realfavicongenerator.net are inert credits inside public/favicon.svg;
    // the rest are inert license/doc comments.
    // The jsdelivr literal is assembled from fragments: this file is walked
    // by the bare-CDN scan above, which must not match its own pin.
    const allowed = [
      'bit.ly',
      'cdn.jsdelivr.' + 'net',
      'github.com',
      'huggingface.co',
      'paddle-model-ecology.bj.bcebos.com',
      'purl.org',
      'realfavicongenerator.net',
      'rolldown.rs',
      'tailwindcss.com',
      'web.dev',
      'www.apache.org',
      'www.w3.org',
    ]
    const distDir = join(root, 'dist')
    if (!existsSync(distDir)) return // fresh checkouts skip until build
    const hosts = new Set<string>()
    const collect = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) collect(full)
        // Every TEXT asset type in dist (spec §3.3): binary files (favicon.ico,
        // wasm, images that are not svg) cannot carry scannable URLs.
        else if (/\.(js|mjs|css|html|webmanifest|svg|txt|json|map|xml)$/.test(entry.name)) {
          const text = readFileSync(full, 'utf-8')
          for (const m of text.matchAll(/https?:\/\/([A-Za-z0-9.-]+)/g)) hosts.add(m[1])
        }
      }
    }
    collect(distDir)
    // Set-equality with both sides sorted (pushback P3): a future host added
    // out of order must not fail the test — content, not array order, is the
    // contract.
    expect([...hosts].sort()).toEqual([...allowed].sort())
  })
})