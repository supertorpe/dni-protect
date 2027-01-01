import { afterEach, describe, expect, it, vi } from 'vitest'

// F-22 safety net: engine reuse and tier-switch lifecycle. The SDK and the
// model loader are mocked — these tests pin the module-level caching
// behaviour, not the SDK.
const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  loadVerifiedTar: vi.fn(),
  tarBlobUrl: vi.fn(),
}))

vi.mock('@paddleocr/paddleocr-js', () => ({
  PaddleOCR: { create: mocks.create },
}))

vi.mock('./modelLoader', () => ({
  loadVerifiedTar: mocks.loadVerifiedTar,
  tarBlobUrl: mocks.tarBlobUrl,
}))

let urlCounter = 0

async function freshEngineModule() {
  // The engine module caches the instance at module level; reset it per test.
  // Importing the engine installs the worker DOM shim as a side effect (F-13).
  vi.resetModules()
  return await import('./engine')
}

afterEach(() => {
  mocks.create.mockReset()
  mocks.loadVerifiedTar.mockReset()
  mocks.tarBlobUrl.mockReset()
  urlCounter = 0
})

function stubLoader(): Array<{ predict: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> }> {
  const engines: Array<{ predict: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> }> = []
  mocks.loadVerifiedTar.mockResolvedValue(new Uint8Array([1]))
  mocks.tarBlobUrl.mockImplementation(() => `blob:tar-${urlCounter++}`)
  mocks.create.mockImplementation(async () => {
    const engine = { predict: vi.fn(), dispose: vi.fn().mockResolvedValue(undefined) }
    engines.push(engine)
    return engine
  })
  return engines
}

describe('getOcrEngine', () => {
  it('reuses the cached engine for the same accuracy tier', async () => {
    const engines = stubLoader()
    const { getOcrEngine } = await freshEngineModule()

    const first = await getOcrEngine(false)
    const second = await getOcrEngine(false)

    expect(second).toBe(first)
    expect(mocks.create).toHaveBeenCalledTimes(1)
    expect(engines[0].dispose).not.toHaveBeenCalled()
  })

  it('disposes the previous engine and creates a new one on tier switch', async () => {
    const engines = stubLoader()
    const { getOcrEngine } = await freshEngineModule()

    const lowAccuracy = await getOcrEngine(false)
    const highAccuracy = await getOcrEngine(true)

    expect(highAccuracy).not.toBe(lowAccuracy)
    expect(mocks.create).toHaveBeenCalledTimes(2)
    // The old engine must be disposed exactly once when the tier changes.
    expect(engines[0].dispose).toHaveBeenCalledTimes(1)
    expect(engines[1].dispose).not.toHaveBeenCalled()
  })

  it('revokes the model blob URLs once the SDK has loaded them', async () => {
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    stubLoader()
    const { getOcrEngine } = await freshEngineModule()

    await getOcrEngine(false)

    // Two tars were minted; both URLs are spent after create() and must be
    // revoked instead of holding ~31 MB alive per engine creation (F-22).
    expect(mocks.tarBlobUrl).toHaveBeenCalledTimes(2)
    expect(revokeSpy.mock.calls.map(([url]) => url)).toEqual(['blob:tar-0', 'blob:tar-1'])
  })

  it('awaits the previous engine teardown before building the replacement', async () => {
    mocks.loadVerifiedTar.mockResolvedValue(new Uint8Array([1]))
    mocks.tarBlobUrl.mockImplementation(() => `blob:tar-${urlCounter++}`)
    let releaseDispose: (() => void) | undefined
    const firstDispose = new Promise<void>((resolve) => {
      releaseDispose = resolve
    })
    mocks.create
      .mockImplementationOnce(async () => ({
        predict: vi.fn(),
        dispose: vi.fn().mockReturnValue(firstDispose),
      }))
      .mockImplementationOnce(async () => ({ predict: vi.fn(), dispose: vi.fn() }))

    const { getOcrEngine } = await freshEngineModule()
    await getOcrEngine(false)
    const switching = getOcrEngine(true)

    // Give every already-resolvable await a chance to run (module import,
    // tar loads are microtask-resolved). The replacement still must not be
    // built because teardown is pending — two full ORT instances side by
    // side was the old fire-and-forget dispose's failure mode (F-22).
    await new Promise((r) => setTimeout(r, 0))
    expect(mocks.create).toHaveBeenCalledTimes(1)

    releaseDispose?.()
    await switching
    expect(mocks.create).toHaveBeenCalledTimes(2)
  })

  it('reports combined download progress from both tars', async () => {
    mocks.loadVerifiedTar.mockImplementation(async (_model: string, onProgress?: (f: number) => void) => {
      onProgress?.(0.5)
      onProgress?.(1)
      return new Uint8Array([1])
    })
    mocks.tarBlobUrl.mockImplementation(() => `blob:tar-${urlCounter++}`)
    mocks.create.mockResolvedValue({ predict: vi.fn(), dispose: vi.fn() } as never)
    const { getOcrEngine } = await freshEngineModule()

    const seen: number[] = []
    await getOcrEngine(false, (fraction) => seen.push(fraction))

    expect(seen).toEqual([0.25, 0.5, 0.75, 1])
  })

  it('installs the worker DOM shim as a side effect of importing the engine module', async () => {
    // F-13: the shim must precede SDK evaluation structurally, not by
    // import-order convention in the worker entry point.
    vi.resetModules()
    const { isWorkerDomShimInstalled } = await import('./workerDomShim')
    expect(isWorkerDomShimInstalled()).toBe(false)
    await import('./engine')
    expect(isWorkerDomShimInstalled()).toBe(true)
  })

})