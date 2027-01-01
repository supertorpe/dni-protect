import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Fresh module state per test: the worker caches the ML scanner promise
// at module scope, so each test re-imports the worker after resetting
// modules. scanic is mocked and records how it was constructed.
const h = vi.hoisted(() => ({
  constructors: [] as Array<Record<string, unknown>>,
  scanCalls: 0,
}))

vi.mock('scanic', () => ({
  Scanner: class {
    constructor(opts: Record<string, unknown>) {
      h.constructors.push(opts)
    }
    async initialize(): Promise<void> {}
    async scan(): Promise<unknown> {
      h.scanCalls++
      return {
        success: true,
        corners: {
          topLeft: { x: 0, y: 0 },
          topRight: { x: 10, y: 0 },
          bottomRight: { x: 10, y: 10 },
          bottomLeft: { x: 0, y: 10 },
        },
        confidence: 0.9,
      }
    }
  },
}))

type PostedMessage = { type: string; id: string; error?: string; name?: string; result?: unknown }

let posted: PostedMessage[] = []

async function loadWorker(): Promise<void> {
  vi.resetModules()
  await import('./document-detection.worker')
}

function dispatch(message: unknown): Promise<void> {
  const handler = self.onmessage as unknown as
    | ((event: { data: unknown }) => Promise<void>)
    | null
  return handler ? handler({ data: message }) : Promise.resolve()
}

function fakeBitmap(): ImageBitmap {
  return { width: 1000, height: 600, close: vi.fn() } as unknown as ImageBitmap
}

/** Stub crypto.subtle so every digest equals the pinned model digest. */
function stubDigestToPin(pinHex: string): void {
  const bytes = new Uint8Array(pinHex.length / 2)
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(pinHex.slice(i * 2, i * 2 + 2), 16)
  vi.stubGlobal('crypto', {
    subtle: { digest: vi.fn(async () => bytes.buffer) },
  })
}

/** Stub crypto.subtle so each asset's digest matches its own pin, keyed
 *  off the fetched content the test serves per URL (S:F-2). */
function stubDigestByContent(pins: Record<string, string>): void {
  const bytesFor = (hex: string): ArrayBuffer => {
    const bytes = new Uint8Array(hex.length / 2)
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
    return bytes.buffer
  }
  vi.stubGlobal('crypto', {
    subtle: {
      digest: vi.fn(async (_algo: unknown, data: ArrayBuffer) => {
        const text = new TextDecoder().decode(data)
        if (text.includes('glue-bytes')) return bytesFor(pins['ort-wasm-simd-threaded.mjs'])
        if (text.includes('wasm-bytes')) return bytesFor(pins['ort-wasm-simd-threaded.wasm'])
        return bytesFor(pins['doccornernet_lean.ort'])
      }),
    },
  })
}

beforeEach(() => {
  posted = []
  h.constructors = []
  h.scanCalls = 0
  vi.spyOn(self, 'postMessage').mockImplementation((msg) => {
    posted.push(msg as PostedMessage)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('ML model path', () => {
  it('surfaces a digest mismatch as an error without scanning', async () => {
    const { SCANIC_ML_PINS } = await import('../services/detection/modelPins')
    // Real digest of the returned bytes will not match the pin.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        arrayBuffer: async () => new TextEncoder().encode('tampered-bytes').buffer,
      })),
    )
    await loadWorker()

    await dispatch({ type: 'detect', id: 'pin-1', bitmap: fakeBitmap() })

    expect(posted).toHaveLength(1)
    expect(posted[0].type).toBe('error')
    expect(posted[0].error).toMatch(/integrity/i)
    expect(posted[0].name).toBe('IntegrityError')
    // No scanner is constructed and no scan runs after a mismatch.
    expect(h.constructors).toHaveLength(0)
    expect(h.scanCalls).toBe(0)
    expect(SCANIC_ML_PINS['doccornernet_lean.ort']).toBeTruthy()
  })

  it('rejects a wasm glue digest mismatch before constructing the scanner (S:F-2)', async () => {
    const { SCANIC_ML_PINS } = await import('../services/detection/modelPins')
    // Every asset hashes to the *model* pin: the model passes, the glue
    // files do not — they must be verified at runtime, not just at build.
    stubDigestToPin(SCANIC_ML_PINS['doccornernet_lean.ort'])
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        arrayBuffer: async () => new TextEncoder().encode('asset-bytes').buffer,
      })),
    )
    await loadWorker()

    await dispatch({ type: 'detect', id: 'glue-1', bitmap: fakeBitmap() })

    expect(posted).toHaveLength(1)
    expect(posted[0].type).toBe('error')
    expect(posted[0].error).toMatch(/integrity/i)
    expect(posted[0].name).toBe('IntegrityError')
    expect(h.constructors).toHaveLength(0)
    expect(h.scanCalls).toBe(0)
  })

  it('constructs the ML scanner with the fetched bytes when the digest matches', async () => {
    const { SCANIC_ML_PINS } = await import('../services/detection/modelPins')
    stubDigestByContent(SCANIC_ML_PINS)
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const body = url.includes('.mjs')
          ? 'glue-bytes'
          : url.includes('.wasm')
            ? 'wasm-bytes'
            : 'model-bytes'
        return {
          ok: true,
          arrayBuffer: async () => new TextEncoder().encode(body).buffer,
        }
      }),
    )
    await loadWorker()

    await dispatch({ type: 'detect', id: 'ml-1', bitmap: fakeBitmap() })

    expect(posted).toHaveLength(1)
    expect(posted[0].type).toBe('result')
    expect(h.constructors).toHaveLength(1)
    const opts = h.constructors[0]
    expect(opts.detector).toBe('ml')
    expect((opts.ml as { modelBytes?: Uint8Array }).modelBytes).toBeInstanceOf(Uint8Array)
    expect(h.scanCalls).toBe(1)
  })
})
