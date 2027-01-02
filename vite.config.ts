import { defineConfig } from 'vitest/config'
import { createLogger, type Logger } from 'vite'
import { readFileSync } from 'node:fs'
import solid from 'vite-plugin-solid'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

const appVersion = JSON.parse(readFileSync('./package.json', 'utf8')).version as string

// Two classes of build warnings are benign, known third-party artifacts that
// would otherwise spam every build:
//
// 1. scanic's bundled onnxruntime-web resolves its wasm glue through
//    new URL("ort.wasm.min.mjs", import.meta.url) as a runtime fallback. The
//    detection worker always passes wasmPaths explicitly, so that branch never
//    executes — Vite merely can't statically resolve the URL at build time.
// 2. @techstark/opencv-js (Emscripten output) carries guarded require() calls
//    for Node builtins (path/fs/crypto) that only run under Node. In the
//    browser those branches are dead code; Vite externalizes them and warns.
//
// Neither is reachable via build.rolldownOptions.onwarn — the ort.wasm notice
// is emitted through config.logger.warnOnce directly — so the only reliable
// interception point is a customLogger. Everything else is delegated untouched.
const isBenignBuildWarning = (msg: string): boolean =>
  (msg.includes('ort.wasm.min.mjs') && msg.includes("doesn't exist at build time")) ||
  msg.includes('has been externalized for browser compatibility')

const baseLogger = createLogger()
const buildLogger: Logger = {
  info: (msg, opts) => baseLogger.info(msg, opts),
  warn: (msg, opts) => {
    if (!isBenignBuildWarning(msg)) baseLogger.warn(msg, opts)
  },
  warnOnce: (msg, opts) => {
    if (!isBenignBuildWarning(msg)) baseLogger.warnOnce(msg, opts)
  },
  error: (msg, opts) => baseLogger.error(msg, opts),
  clearScreen: (type) => baseLogger.clearScreen(type),
  hasErrorLogged: (error) => baseLogger.hasErrorLogged(error),
  get hasWarned() {
    return baseLogger.hasWarned
  },
  set hasWarned(value) {
    baseLogger.hasWarned = value
  },
}

// Mirrors public/_headers so dev/preview serve the same response headers
// as the deployed (Cloudflare Pages) build.
// 'unsafe-eval' + 'wasm-unsafe-eval' in script-src: paddleocr-js builds
// Error subclasses with `new Function` and onnxruntime/scanic glue
// instantiates WASM; without them OCR and ML detection die with CSP
// EvalError/CompileError.
const securityHeaders = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self' blob: data: https://paddle-model-ecology.bj.bcebos.com https://huggingface.co; worker-src 'self' blob:; manifest-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'none'",
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
  'Permissions-Policy': 'camera=(self)',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
}

export default defineConfig({
  define: {
    // Baked-in app version for the Topbar badge (plan Task 10).
    __APP_VERSION__: JSON.stringify(appVersion),
  },
  server: {
    host: '0.0.0.0',
    allowedHosts: ["2bfb18d639b1fc71.zhce43prhrpz.opentunnel.xyz"],
    headers: securityHeaders,
  },
  preview: {
    headers: securityHeaders,
  },
  customLogger: buildLogger,
  plugins: [
    tailwindcss(),
    solid(),
    VitePWA({
      registerType: 'prompt',
      workbox: {
        // Precache app shell only. Worker chunks (~11 MB each) and ORT wasm
        // (~81 MB) are fetched at runtime — workbox refuses files > 2 MiB by
        // default, and precaching them would bloat the install.
        globPatterns: [
          '**/*.{js,css,html,svg,png,jpeg,webp}',
          // DP-01: these two were offline gaps (neither matched the brace
          // glob; manifest.webmanifest is added separately by the plugin).
          'favicon.ico',
          'site.webmanifest',
        ],
        globIgnores: ['**/worker-*.js', '**/*worker*.js'],
        runtimeCaching: [
          {
            // The wasm lives under a version-keyed directory
            // (/ort/<version>/, see scripts/copy-ort-wasm.mjs): an ORT bump
            // ships new URLs, so CacheFirst can never serve stale wasm
            // paired with fresh glue (F-07).
            urlPattern: /\/ort\/.*\.wasm$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'ort-wasm',
              expiration: { maxEntries: 8, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
          {
            // Scanic detection assets: the DocCornerNet model (~2 MB,
            // hash-pinned) and its ORT wasm glue. Fetched at runtime by
            // the detection worker and verified against the pin before
            // use. NetworkFirst (not CacheFirst): unlike the ORT wasm,
            // these URLs are NOT version-keyed — a pin bump ships new
            // bytes at the same URL, and a stale cache would fail the
            // worker's hash check with no retry. NetworkFirst always
            // refreshes when online and serves the cache when offline,
            // so offline auto-detection works after the first online
            // load (F-23).
            urlPattern: /\/scanic-ml\/.*\.(ort|wasm|mjs)$/,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'scanic-ml',
              expiration: { maxEntries: 8, maxAgeSeconds: 60 * 60 * 24 * 30 },
              networkTimeoutSeconds: 10,
            },
          },
          {
            // OCR/detection worker chunks (~11 MB each). Runtime-cached, not
            // precached, to keep the install bundle small (see globIgnores):
            // the first controlled load fetches them through the SW, after
            // which a cold offline restart loads them from Cache Storage
            // (DP-01 audit fix). Content-hashed filenames make CacheFirst
            // safe — a new build is a new URL, so stale bytes are impossible.
            urlPattern: /\/assets\/.*worker.*\.js$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'worker-chunks',
              expiration: { maxEntries: 4, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
          {
            // ORT glue module — the .wasm half already has its own entry
            // (above), the .mjs half was the DP-01 gap. URLs are
            // version-keyed (/ort/<semver>/, F-07), so CacheFirst can never
            // pair stale glue with fresh wasm.
            urlPattern: /\/ort\/.*\.mjs$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'ort-glue',
              expiration: { maxEntries: 4, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
        ],
      },
    }),
  ],
  build: {
    // The OCR and detection worker bundles are intentionally huge: each packs
    // paddleocr + opencv + onnxruntime-web (and scanic's bundled ORT) for
    // fully on-device inference, landing around ~11 MB. They are lazy-loaded
    // module workers and are excluded from the PWA precache (globIgnores
    // above), so the size is a build-output artifact, not runtime/install
    // bloat. Raise the threshold so these expected worker chunks don't trip
    // Vite's generic >500 kB notice on every build; the app-shell chunk stays
    // far below it, so a genuine app-chunk regression would still be caught.
    chunkSizeWarningLimit: 12000,
  },
  test: {
    environment: 'jsdom',
    // Playwright specs live in tests/privacy (*.spec.ts) and must not be
    // collected here; every vitest test lives under src/.
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./src/test/setup.ts'],
    coverage: {
      provider: 'v8',
      thresholds: {
        statements: 80,
        branches: 70,
        functions: 82,
        lines: 84,
      },
    },
  },
})
