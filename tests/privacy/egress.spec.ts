import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { MARKER, MODEL_HOSTS, observeRequests, runFullFlow } from './helpers'

const FIXTURE = join(import.meta.dirname, '..', 'fixtures', 'synthetic-dni-front.png')
const ALLOWED_HOSTS = new Set(['localhost', ...MODEL_HOSTS])

test('full flow: no origin outside the allowlist, no marker in any request', async ({ context, page }) => {
  const seen = observeRequests(context)

  // Fresh context ⇒ empty Cache Storage ⇒ the known cross-origin model
  // downloads MUST occur during this run (they originate in the OCR worker).
  const filename = await runFullFlow(page, FIXTURE)

  // Coverage self-check (spec pushback F-1): the observer must actually see
  // worker-originated cross-origin traffic, or the allowlist loop below has
  // proven nothing.
  await expect
    .poll(() => seen.filter((r) => r.url.includes('bcebos.com') && r.method === 'GET').length, {
      timeout: 60_000,
      message: 'observer never saw the known model downloads — capture is incomplete (worker requests missing?)',
    })
    .toBeGreaterThanOrEqual(2)

  for (const r of seen) {
    if (!r.url.startsWith('http')) continue // blob:/data: are local by definition
    const host = new URL(r.url).hostname
    expect(ALLOWED_HOSTS.has(host), `unexpected origin: ${r.method} ${r.url}`).toBe(true)
    if (host !== 'localhost') {
      expect(r.method, `cross-origin non-GET: ${r.method} ${r.url}`).toBe('GET')
      expect(r.postData ?? '', `cross-origin body: ${r.url}`).toBe('')
    }
    expect(r.url.includes(MARKER) || (r.postData ?? '').includes(MARKER), `marker leaked into ${r.url}`).toBe(false)
  }

  expect(filename).toBe('dni-copia-anverso.png')

  // Persistence cleanliness (spec §3.3 Layer 2 step 3): no marker may remain
  // in any browser storage sink after the run. Cache scan is bounded to the
  // first 2 MB per entry — caches only ever hold fixed asset/model URLs, so
  // the bound is a tripwire, not an exhaustive search (audit T-12 method).
  const persisted = await page.evaluate(async (marker: string) => {
    const ls = JSON.stringify(Object.entries(localStorage))
    const ss = JSON.stringify(Object.entries(sessionStorage))
    const cookie = document.cookie
    const cacheHits: string[] = []
    for (const name of await caches.keys()) {
      const c = await caches.open(name)
      for (const req of await c.keys()) {
        const resp = await c.match(req)
        if (!resp) continue
        const buf = new Uint8Array(await resp.arrayBuffer())
        const head = new TextDecoder('latin1').decode(buf.subarray(0, Math.min(buf.length, 2_000_000)))
        if (head.includes(marker)) cacheHits.push(req.url)
      }
    }
    return { ls, ss, cookie, cacheHits }
  }, MARKER)
  expect(persisted.ls + persisted.ss + persisted.cookie, 'marker persisted in web storage').not.toContain(MARKER)
  expect(persisted.cacheHits, 'marker found in Cache Storage').toEqual([])
})
