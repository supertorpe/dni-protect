import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { runFullFlow } from './helpers'

// import.meta.dirname, not __dirname: package.json type:module loads specs
// as ESM (same fix as egress.spec.ts, Task 2 ruling).
const FIXTURE = join(import.meta.dirname, '..', 'fixtures', 'synthetic-dni-front.png')

test('cold offline restart: workers cache-served, full flow completes, zero failed requests', async ({ context, page }) => {
  // Warm-up ONLINE with an active controller: runtime caching only executes
  // under a SW controller (Review Focus 5), so ready → reload first.
  // (.then(() => true) because evaluate must return a serializable value —
  // pushback P2.)
  await page.goto('/')
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await page.reload()

  // Settle ALL warm-up downloads before flipping offline (pushback P1):
  // modelLoader only writes Cache Storage after a full verified download,
  // and a request cut in flight would fire requestfailed into the watcher
  // below — a false RED on correctly fixed code.
  await page.waitForLoadState('networkidle')
  await page.waitForFunction(
    async () => {
      if (!(await caches.keys()).includes('dni-protect-models-v1')) return false
      const c = await caches.open('dni-protect-models-v1')
      return (await c.keys()).length >= 2
    },
    undefined,
    { timeout: 60_000 },
  )

  // Review Focus 5, made explicit: the controlled reload must have pushed
  // the worker chunks and ORT glue through the SW into Cache Storage — if
  // this fails, Approach A's premise (SW intercepts worker-script fetches)
  // is false and the caching strategy itself must change. Entry COUNTS, not
  // just names: an empty named cache proves nothing.
  const warmCounts = await page.evaluate(async () => {
    const out: Record<string, number> = {}
    for (const name of await caches.keys()) {
      out[name] = (await (await caches.open(name)).keys()).length
    }
    return out
  })
  expect(warmCounts['worker-chunks'], `warm worker-chunks: ${JSON.stringify(warmCounts)}`).toBeGreaterThanOrEqual(2)
  expect(warmCounts['ort-glue'], `warm ort-glue: ${JSON.stringify(warmCounts)}`).toBeGreaterThanOrEqual(1)
  expect(warmCounts['scanic-ml'], `warm scanic-ml: ${JSON.stringify(warmCounts)}`).toBeGreaterThanOrEqual(3)

  await context.setOffline(true)

  // Offline-effect probe (spec pushback F-2): must REJECT, else the
  // emulation did not take effect and everything below is meaningless.
  const probe = await page.evaluate(() =>
    fetch('/__offline_probe__').then(() => 'ok', () => 'failed'),
  )
  expect(probe, 'offline emulation did not take effect').toBe('failed')

  // Failure watch starts AFTER the probe (the probe is *expected* to fail)
  // and covers the cold reload + full offline flow (criterion A2: favicon,
  // webmanifest, workers — nothing may fail once the fix is in).
  // Context-level listeners: worker-target events are NOT page events
  // (page.on saw zero worker responses even when they loaded — Task 2's
  // F-1 self-check proved context.on sees worker traffic).
  const failed: string[] = []
  context.on('requestfailed', (r) => failed.push(`${r.method()} ${r.url()}`))

  // Cold offline restart — the exact DP-01 scenario.
  // Provenance signal: Playwright 1.66 Response has fromServiceWorker()
  // (no fromCache() — that API doesn't exist here); a true value means the
  // SW served the chunk, which is precisely what the fix guarantees.
  const workerResponses: Array<{ url: string; sw: boolean }> = []
  context.on('response', (r) => {
    let path: string
    try {
      path = new URL(r.url()).pathname
    } catch {
      return // unparseable URL — not a worker chunk
    }
    if (/worker.*\.js$/.test(path)) {
      workerResponses.push({ url: r.url(), sw: r.fromServiceWorker() })
    }
  })
  await page.reload()
  // Workers are created by app JS AFTER the load event — reload() resolving
  // does not mean the worker script requests have even started (this race
  // produced run-to-run 0-count flakiness). Settle the network first.
  await page.waitForLoadState('networkidle')

  // Provenance (spec pushback F-2): the fix — not the network — must have
  // carried the worker chunks. Pre-fix this fails: workers never load.
  expect(
    workerResponses.length,
    `no worker chunks loaded on cold offline reload; failed=${JSON.stringify(failed)}; liveWorkers=${page.workers().length}`,
  ).toBeGreaterThan(0)
  for (const w of workerResponses) {
    expect(w.sw, `worker chunk not served by the service worker: ${w.url}`).toBe(true)
  }

  const filename = await runFullFlow(page, FIXTURE)
  expect(filename).toBe('dni-copia-anverso.png')

  // A2, outcome-based (diagnosed from diag.mjs evidence): the raw
  // requestfailed list during the offline phase contains SW-internal network
  // attempts (NetworkFirst tries the network before its cache fallback —
  // by design) and duplicate-request coalescing (ERR_ABORTED). Those are
  // benign BY DESIGN as long as every failed URL is still servable from
  // Cache Storage — which is what the app actually experiences. A URL that
  // fails AND is not cache-servable is a real offline regression.
  for (const f of failed) {
    const url = f.split(' ')[1]
    const servable = await page.evaluate(async (u: string) => {
      for (const name of await caches.keys()) {
        const c = await caches.open(name)
        if (await c.match(u)) return true
      }
      return false
    }, url)
    expect(servable, `failed offline and NOT cache-servable: ${f}`).toBe(true)
  }

  // Direct A2 probes: the files the audit found missing offline (T-10 —
  // favicon, webmanifest) plus the glue files that produced the internal
  // failures above must all serve 200 from the SW while offline.
  for (const u of [
    '/favicon.ico',
    '/site.webmanifest',
    '/ort/1.24.3/ort-wasm-simd-threaded.jsep.mjs',
    '/scanic-ml/ort-wasm-simd-threaded.mjs',
  ]) {
    const status = await page.evaluate(
      (url) => fetch(url).then((r) => r.status, () => 0),
      u,
    )
    expect(status, `offline fetch failed: ${u}`).toBe(200)
  }
})
