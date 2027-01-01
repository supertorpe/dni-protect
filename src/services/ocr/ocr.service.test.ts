import { afterEach, describe, expect, it, vi } from 'vitest'
import { runOcr, terminateOcr, OcrTerminatedError } from './ocr.service'

type Handler = (event: { data: unknown }) => void

class FakeWorker {
  onmessage: Handler | null = null
  onerror: ((event: { message: string }) => void) | null = null
  responded: Array<{ id: string; type: string }> = []
  postMessage(msg: { id: string; type: string }): void {
    this.responded.push({ id: msg.id, type: msg.type })
  }
  terminate(): void {}
}

function installFakeWorker(): FakeWorker {
  const worker = new FakeWorker()
  // Stub Worker as a constructor that hands back the shared fake instance.
  vi.stubGlobal('Worker', function () {
    return worker
  })
  return worker
}

/** Stub Worker so every construction yields a new fake, tracked in order. */
function installCountingWorkers(): FakeWorker[] {
  const workers: FakeWorker[] = []
  vi.stubGlobal('Worker', function () {
    const worker = new FakeWorker()
    workers.push(worker)
    return worker
  })
  return workers
}

function fakeBitmap(): ImageBitmap {
  return { width: 1600, height: 1000, close: vi.fn() } as unknown as ImageBitmap
}

afterEach(() => {
  terminateOcr()
  vi.unstubAllGlobals()
})

describe('runOcr', () => {
  it('resolves with the worker result', async () => {
    const worker = installFakeWorker()
    const promise = runOcr(fakeBitmap(), 'front', { highAccuracy: false })
    // Simulate the worker answering asynchronously.
    setTimeout(() => {
      worker.onmessage?.({
        data: {
          type: 'result',
          id: worker.responded[0].id,
          result: { fields: [], mrz: null, pass: 'normal', durationMs: 1 },
        },
      })
    }, 0)
    const result = await promise
    expect(result.fields).toEqual([])
  })

  it('rejects with the worker error message', async () => {
    const worker = installFakeWorker()
    const promise = runOcr(fakeBitmap(), 'front', { highAccuracy: false })
    setTimeout(() => {
      worker.onmessage?.({
        data: { type: 'error', id: worker.responded[0].id, error: 'predict exploded' },
      })
    }, 0)
    await expect(promise).rejects.toThrow('predict exploded')
  })

  it('preserves name, stack and code from a worker error response', async () => {
    const worker = installFakeWorker()
    const promise = runOcr(fakeBitmap(), 'front', { highAccuracy: false })
    setTimeout(() => {
      worker.onmessage?.({
        data: {
          type: 'error',
          id: worker.responded[0].id,
          error: 'document.querySelector is not a function',
          name: 'TypeError',
          stack: 'TypeError: document.querySelector is not a function\n    at ocr.worker.ts:42',
          code: 'ERR_SHIM',
        },
      })
    }, 0)
    const err = await promise.catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toBe('document.querySelector is not a function')
    expect((err as Error).name).toBe('TypeError')
    expect((err as Error).stack).toContain('ocr.worker.ts:42')
    expect((err as Error & { code?: string }).code).toBe('ERR_SHIM')
  })

  it('rejects in-flight requests when the worker errors', async () => {
    const worker = installFakeWorker()
    const promise = runOcr(fakeBitmap(), 'front', { highAccuracy: false })
    // The worker dies before answering: the request must settle, not hang.
    worker.onerror?.({ message: 'worker crashed' })
    await expect(promise).rejects.toThrow('worker crashed')
  })

  it('settles in-flight requests when the worker is terminated', async () => {
    installFakeWorker()
    const promise = runOcr(fakeBitmap(), 'front', { highAccuracy: false })
    // F-26: termination (tier toggle / reset) is an expected outcome — the
    // request must settle with the termination signal, never hang.
    terminateOcr()
    await expect(promise).rejects.toThrow('OCR terminated')
  })

  it('marks the termination error as typed, not message-matched', async () => {
    // F-26 fix: the settlement is an OcrTerminatedError instance, so the
    // consumer discriminates by type — rewording the message can no longer
    // misclassify a termination as a real failure.
    installFakeWorker()
    const promise = runOcr(fakeBitmap(), 'front', { highAccuracy: false })
    terminateOcr()
    await expect(promise).rejects.toBeInstanceOf(OcrTerminatedError)
  })

  it('rejects and closes the bitmap when postMessage throws', async () => {
    const worker = installFakeWorker()
    worker.postMessage = () => {
      throw new Error('clone failed')
    }
    const bitmap = fakeBitmap()
    const promise = runOcr(bitmap, 'front', { highAccuracy: false })
    await expect(promise).rejects.toThrow('clone failed')
    expect(bitmap.close).toHaveBeenCalled()
  })

  it('rejects when Worker is unavailable', async () => {
    vi.stubGlobal('Worker', undefined)
    await expect(runOcr(fakeBitmap(), 'front', { highAccuracy: false })).rejects.toThrow(
      /not supported/i,
    )
  })

  it('constructs a fresh worker for the request after a crash', async () => {
    const workers = installCountingWorkers()

    const first = runOcr(fakeBitmap(), 'front', { highAccuracy: false })
    workers[0].onerror?.({ message: 'worker crashed' })
    await expect(first).rejects.toThrow('worker crashed')

    // The dead worker must not be handed out again: the next request gets
    // a freshly constructed worker instead of posting into the void.
    const second = runOcr(fakeBitmap(), 'front', { highAccuracy: false })
    expect(workers.length).toBe(2)

    // Settle the second request so nothing dangles.
    setTimeout(() => {
      workers[1].onmessage?.({
        data: {
          type: 'result',
          id: workers[1].responded[0].id,
          result: { fields: [], mrz: null, pass: 'normal', durationMs: 1 },
        },
      })
    }, 0)
    await second
  })

  it('delivers progress stages and percentages to onProgress without settling the request', async () => {
    const worker = installFakeWorker()
    const stages: Array<[string, number | undefined]> = []
    const promise = runOcr(fakeBitmap(), 'front', {
      highAccuracy: false,
      onProgress: (stage, percent) => stages.push([stage, percent]),
    })
    const id = worker.responded[0].id
    worker.onmessage?.({ data: { type: 'progress', id, stage: 'models', percent: 42 } })
    worker.onmessage?.({ data: { type: 'progress', id, stage: 'predict', percent: 65 } })
    worker.onmessage?.({
      data: {
        type: 'result',
        id,
        result: { fields: [], mrz: null, pass: 'normal', durationMs: 1 },
      },
    })
    await expect(promise).resolves.toMatchObject({ durationMs: 1 })
    expect(stages).toEqual([
      ['models', 42],
      ['predict', 65],
    ])
  })

  it('posts a cancel for the request when it times out (F-15)', async () => {
    const worker = installFakeWorker()
    vi.useFakeTimers()
    try {
      const promise = runOcr(fakeBitmap(), 'front', {
        highAccuracy: false,
        timeoutMs: 50,
      })
      const id = worker.responded[0].id
      const assertion = expect(promise).rejects.toThrow(/timed out/i)
      await vi.advanceTimersByTimeAsync(60)
      await assertion
      // The worker still holds the request in its queue; settling the
      // caller alone would leave it serializing the next request behind
      // the stale one (F-15).
      expect(worker.responded).toContainEqual({ id, type: 'cancel' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects with a timeout error when the worker never responds', async () => {
    installFakeWorker()
    vi.useFakeTimers()
    try {
      const promise = runOcr(fakeBitmap(), 'front', {
        highAccuracy: false,
        timeoutMs: 50,
      })
      // Attach the assertion before advancing, so the rejection is never
      // momentarily unhandled.
      const assertion = expect(promise).rejects.toThrow(/timed out/i)
      await vi.advanceTimersByTimeAsync(60)
      await assertion
    } finally {
      vi.useRealTimers()
    }
  })
})