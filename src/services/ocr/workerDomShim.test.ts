import { describe, expect, it } from 'vitest'
import { installWorkerDomShim } from './workerDomShim'

describe('installWorkerDomShim', () => {
  it('is a no-op when a real document exists (main thread)', () => {
    const before = document
    installWorkerDomShim()
    expect(document).toBe(before)
  })

  it('installs inert query stubs when no real document exists (worker scope)', () => {
    // jsdom always has a document; shadow it with an undefined-valued global
    // so the shim takes its worker branch (`typeof document` is 'undefined'
    // for undefined-valued properties too), then restore the real one.
    const original = Object.getOwnPropertyDescriptor(globalThis, 'document')
    Object.defineProperty(globalThis, 'document', {
      value: undefined,
      writable: true,
      configurable: true,
    })
    try {
      installWorkerDomShim()
      const shim = (globalThis.document ?? {}) as unknown as {
        querySelector(selector: string): null
        querySelectorAll(selector: string): unknown[]
      }
      // The dev-only Vite client probes for a CSP nonce and style/link nodes
      // at module scope; both probes must answer "no match" instead of
      // throwing, or worker evaluation dies with a TypeError.
      expect(shim.querySelector('meta[property=csp-nonce]')).toBeNull()
      expect(shim.querySelectorAll('link')).toEqual([])
      expect(Array.from(shim.querySelectorAll('style[data-vite-dev-id]'))).toEqual([])
    } finally {
      if (original) Object.defineProperty(globalThis, 'document', original)
      else delete (globalThis as Record<string, unknown>).document
    }
  })
})