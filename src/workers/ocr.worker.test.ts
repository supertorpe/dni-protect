import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The worker under test is imported for its side effect (registering
// self.onmessage); its heavy dependencies are mocked so handleRun can be
// driven with controlled promises.
vi.mock('../services/ocr/engine', () => ({ getOcrEngine: vi.fn() }))
vi.mock('../services/ocr/downscale', () => ({ downscaleForOcr: vi.fn() }))
vi.mock('../services/ocr/rotate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/ocr/rotate')>()
  return { ...actual, rotate90Cw: vi.fn() }
})

import { getOcrEngine, type OcrEngine } from '../services/ocr/engine'
import { downscaleForOcr } from '../services/ocr/downscale'
import { rotate90Cw } from '../services/ocr/rotate'
import './ocr.worker'

type PostedMessage = { type: string; id: string; stage?: string; percent?: number }

let posted: PostedMessage[] = []

function dispatch(message: unknown): Promise<void> {
  const handler = self.onmessage as unknown as
    | ((event: { data: unknown }) => Promise<void>)
    | null
  return handler ? handler({ data: message }) : Promise.resolve()
}

/** Final (non-progress) responses, in order. */
function finals(): PostedMessage[] {
  return posted.filter((m) => m.type !== 'progress')
}

function fakeBitmap(): ImageBitmap {
  return { width: 1000, height: 600, close: vi.fn() } as unknown as ImageBitmap
}

function runRequest(
  id: string,
  bitmap: ImageBitmap = fakeBitmap(),
  side: 'front' | 'back' = 'front',
): unknown {
  return { type: 'run', id, bitmap, side, highAccuracy: false }
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  posted = []
  vi.spyOn(self, 'postMessage').mockImplementation((msg) => {
    posted.push(msg as PostedMessage)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('request serialization (F-08)', () => {
  it('does not start a second run while one is in flight', async () => {
    const gates: Array<(items: []) => void> = []
    const predict = vi.fn(
      () => new Promise<[]>((resolve) => { gates.push(resolve) }),
    )
    vi.mocked(getOcrEngine).mockResolvedValue({
      predict,
      dispose: vi.fn(),
    } as unknown as OcrEngine)
    vi.mocked(downscaleForOcr).mockResolvedValue({ bitmap: fakeBitmap(), scale: 1 })

    const first = dispatch(runRequest('a'))
    const second = dispatch(runRequest('b'))
    await tick()

    // The engine is a single cached PaddleOCR instance: two concurrent
    // predict calls rest on an SDK re-entrancy assumption no code or test
    // pins (F-08). The second request must wait for the first to settle.
    expect(gates.length).toBe(1)

    gates[0]([])
    await first
    await tick()

    // Only after the first run settled does the second start.
    expect(gates.length).toBe(2)
    gates[1]([])
    await second

    // Responses keep request order and correlate by id.
    expect(finals().map((m) => m.id)).toEqual(['a', 'b'])
  })
})

describe('progress reporting', () => {
  it('posts overall percentages: download progress then stage range starts', async () => {
    vi.mocked(downscaleForOcr).mockResolvedValue({ bitmap: fakeBitmap(), scale: 1 })
    vi.mocked(getOcrEngine).mockImplementation(async (_highAccuracy, onProgress) => {
      onProgress?.(0.5)
      return { predict: vi.fn(async () => []), dispose: vi.fn() } as unknown as OcrEngine
    })

    await dispatch(runRequest('prog-1', fakeBitmap(), 'front'))

    const progress = posted.filter((m) => m.type === 'progress')
    expect(progress).toEqual([
      { type: 'progress', id: 'prog-1', stage: 'models', percent: 0 },
      { type: 'progress', id: 'prog-1', stage: 'models', percent: 33 },
      { type: 'progress', id: 'prog-1', stage: 'predict', percent: 65 },
      { type: 'progress', id: 'prog-1', stage: 'classify', percent: 90 },
    ])
  })

  it('splits the second pass ranges for the back side', async () => {
    vi.mocked(downscaleForOcr).mockResolvedValue({ bitmap: fakeBitmap(), scale: 1 })
    vi.stubGlobal('createImageBitmap', vi.fn(async () => fakeBitmap()))
    vi.mocked(getOcrEngine).mockResolvedValue({
      predict: vi.fn(async () => []),
      dispose: vi.fn(),
    } as unknown as OcrEngine)
    vi.mocked(rotate90Cw).mockReturnValue({
      canvas: {} as unknown as OffscreenCanvas,
      width: 600,
      height: 1000,
    })

    await dispatch(runRequest('prog-back', fakeBitmap(), 'back'))

    const progress = posted.filter((m) => m.type === 'progress')
    expect(progress.map((m) => `${m.stage}:${m.percent}`)).toEqual([
      'models:0',
      'predict:65',
      'classify:80',
      'predict:85',
      'classify:95',
    ])
  })
})

describe('queued cancellation (F-15)', () => {
  it('drops a queued run cancelled before it starts instead of running it', async () => {
    const gates: Array<(items: []) => void> = []
    const predict = vi.fn(() => new Promise<[]>((resolve) => { gates.push(resolve) }))
    vi.mocked(getOcrEngine).mockResolvedValue({
      predict,
      dispose: vi.fn(),
    } as unknown as OcrEngine)
    vi.mocked(downscaleForOcr).mockResolvedValue({ bitmap: fakeBitmap(), scale: 1 })

    const first = dispatch(runRequest('a'))
    const second = dispatch(runRequest('b'))
    await tick()
    expect(gates.length).toBe(1)

    // 'b' is still queued behind 'a': cancelling it must prevent the run
    // entirely, not merely settle the caller while the worker still works.
    await dispatch({ type: 'cancel', id: 'b' })
    gates[0]([])
    await first
    await second
    await tick()

    expect(predict).toHaveBeenCalledTimes(1)
    expect(finals().map((m) => `${m.id}:${m.type}`)).toEqual(['a:result', 'b:error'])
    expect((posted.find((m) => m.id === 'b') as { error?: string } | undefined)?.error).toMatch(/cancel/i)
  })
})

describe('bitmap hygiene on the error path (F-12)', () => {
  it('closes the downscaled input when predict throws', async () => {
    const received = fakeBitmap()
    const input = fakeBitmap()
    vi.mocked(downscaleForOcr).mockResolvedValue({ bitmap: input, scale: 1 })
    vi.mocked(getOcrEngine).mockResolvedValue({
      predict: vi.fn(async () => {
        throw new Error('predict exploded')
      }),
      dispose: vi.fn(),
    } as unknown as OcrEngine)

    await dispatch(runRequest('x', received))

    expect(finals().map((m) => `${m.id}:${m.type}`)).toEqual(['x:error'])
    expect(received.close).toHaveBeenCalled()
    // The downscaled copy was created before the failure: the error path
    // used to close only the received bitmap, leaking ~1600px RGBA buffers
    // for the whole session (F-12).
    expect(input.close).toHaveBeenCalled()
  })

  it('closes the rotated bitmap when the second pass throws', async () => {
    const received = fakeBitmap()
    const input = fakeBitmap()
    const rotated = fakeBitmap()
    vi.mocked(downscaleForOcr).mockResolvedValue({ bitmap: input, scale: 1 })
    vi.mocked(rotate90Cw).mockReturnValue({
    canvas: {} as unknown as OffscreenCanvas,
    width: 600,
    height: 1000,
  })
    vi.stubGlobal('createImageBitmap', vi.fn(async () => rotated))
    let call = 0
    vi.mocked(getOcrEngine).mockResolvedValue({
      predict: vi.fn(async () => {
        call++
        if (call === 1) return []
        throw new Error('second pass exploded')
      }),
      dispose: vi.fn(),
    } as unknown as OcrEngine)

    await dispatch(runRequest('y', received, 'back'))

    expect(finals().map((m) => `${m.id}:${m.type}`)).toEqual(['y:error'])
    expect(received.close).toHaveBeenCalled()
    expect(input.close).toHaveBeenCalled()
    // The rotated copy is built before the first pass consumes the input;
    // a failure in that pass must not leak it.
    expect(rotated.close).toHaveBeenCalled()
  })
})

describe('error reporting (safety net)', () => {
  it('posts the failure message for a thrown predict error', async () => {
    vi.mocked(downscaleForOcr).mockResolvedValue({ bitmap: fakeBitmap(), scale: 1 })
    vi.mocked(getOcrEngine).mockResolvedValue({
      predict: vi.fn(async () => {
        throw new Error('predict exploded')
      }),
      dispose: vi.fn(),
    } as unknown as OcrEngine)

    await dispatch(runRequest('err-1'))

    const final = finals()[0] as unknown as { type: string; id: string; error?: string }
    expect(final.type).toBe('error')
    expect(final.error).toBe('predict exploded')
  })
})

describe('error diagnostics (F-17)', () => {
  it('includes name and stack when predict throws a named error', async () => {
    vi.mocked(downscaleForOcr).mockResolvedValue({ bitmap: fakeBitmap(), scale: 1 })
    vi.mocked(getOcrEngine).mockResolvedValue({
      predict: vi.fn(async () => {
        const err = new TypeError('document.querySelector is not a function')
        err.stack = 'TypeError: document.querySelector is not a function\n    at fake:1'
        throw err
      }),
      dispose: vi.fn(),
    } as unknown as OcrEngine)

    await dispatch(runRequest('diag-1'))

    const final = finals()[0] as unknown as {
      type: string
      id: string
      error?: string
      name?: string
      stack?: string
    }
    expect(final.type).toBe('error')
    expect(final.error).toBe('document.querySelector is not a function')
    expect(final.name).toBe('TypeError')
    expect(final.stack).toContain('fake:1')
  })
})

describe('failure isolation', () => {
  it('processes the next request after one fails', async () => {
    let call = 0
    vi.mocked(getOcrEngine).mockResolvedValue({
      predict: vi.fn(async () => {
        call++
        if (call === 1) throw new Error('first exploded')
        return []
      }),
      dispose: vi.fn(),
    } as unknown as OcrEngine)
    vi.mocked(downscaleForOcr).mockResolvedValue({ bitmap: fakeBitmap(), scale: 1 })

    await dispatch(runRequest('c'))
    await dispatch(runRequest('d'))

    // A failed run must not wedge the queue: the next request still runs.
    expect(finals().map((m) => `${m.id}:${m.type}`)).toEqual(['c:error', 'd:result'])
  })
})