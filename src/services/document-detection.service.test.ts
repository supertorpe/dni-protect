import { afterEach, describe, expect, it, vi } from 'vitest'
import { detectDocument, warmupDetection, cancelDetection, DetectionError } from './document-detection.service'
import type { DetectionResult } from '../models/detection'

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
  return { width: 100, height: 80, close() {} } as unknown as ImageBitmap
}

afterEach(() => {
  vi.unstubAllGlobals()
  cancelDetection()
})

describe('detectDocument', () => {
  it('resolves with the worker result', async () => {
    const worker = installFakeWorker()
    const promise = detectDocument(fakeBitmap())
    // Simulate the worker answering asynchronously.
    setTimeout(() => {
      worker.onmessage?.({
        data: {
          type: 'result',
          id: worker.responded[0].id,
          result: { status: 'detected', corners: null, confidence: 1, width: 100, height: 80 },
        },
      })
    }, 0)
    const result: DetectionResult = await promise
    expect(result.status).toBe('detected')
  })

  it('rejects with a DetectionError on a worker error response', async () => {
    const worker = installFakeWorker()
    const promise = detectDocument(fakeBitmap())
    setTimeout(() => {
      worker.onmessage?.({ data: { type: 'error', id: worker.responded[0].id, error: 'boom' } })
    }, 0)
    await expect(promise).rejects.toBeInstanceOf(DetectionError)
    await expect(promise).rejects.toThrow('boom')
  })

  it('preserves worker error diagnostics on the thrown DetectionError', async () => {
    const worker = installFakeWorker()
    const promise = detectDocument(fakeBitmap())
    setTimeout(() => {
      worker.onmessage?.({
        data: {
          type: 'error',
          id: worker.responded[0].id,
          error: 'scanic exploded',
          name: 'IntegrityError',
          stack: 'IntegrityError: scanic exploded\n    at detect:11',
          code: 'ERR_PIN',
        },
      })
    }, 0)
    const err = await promise.catch((e: unknown) => e)
    expect(err).toBeInstanceOf(DetectionError)
    expect((err as Error).message).toBe('scanic exploded')
    expect((err as Error).name).toBe('IntegrityError')
    expect((err as Error).stack).toContain('detect:11')
    expect((err as DetectionError).code).toBe('ERR_PIN')
  })

  it('rejects with a DetectionError when Worker is missing', async () => {
    vi.stubGlobal('Worker', undefined)
    await expect(detectDocument(fakeBitmap())).rejects.toBeInstanceOf(DetectionError)
    await expect(detectDocument(fakeBitmap())).rejects.toThrow(/not supported/i)
  })
})

describe('worker lifecycle', () => {
  it('settles in-flight detection when the worker errors', async () => {
    const worker = installFakeWorker()
    const promise = detectDocument(fakeBitmap())
    // The worker dies before answering: the request must settle, not hang.
    worker.onerror?.({ message: 'scanic crashed' })
    await expect(promise).rejects.toBeInstanceOf(DetectionError)
    await expect(promise).rejects.toThrow('scanic crashed')
  })

  it('rejects with a DetectionError and posts a cancel when the worker never responds', async () => {
    const worker = installFakeWorker()
    vi.useFakeTimers()
    try {
      const promise = detectDocument(fakeBitmap(), 50)
      const id = worker.responded[0].id
      const assertion = expect(promise).rejects.toBeInstanceOf(DetectionError)
      await vi.advanceTimersByTimeAsync(60)
      await assertion
      await expect(promise).rejects.toThrow(/timed out/i)
      expect(worker.responded).toContainEqual({ id, type: 'cancel' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('constructs a fresh worker after a crash', async () => {
    const workers = installCountingWorkers()

    const first = detectDocument(fakeBitmap())
    workers[0].onerror?.({ message: 'scanic crashed' })
    await expect(first).rejects.toBeInstanceOf(DetectionError)
    await expect(first).rejects.toThrow('scanic crashed')

    // The dead worker must not be reused: every later attempt would
    // otherwise wait the full timeout before failing.
    const second = detectDocument(fakeBitmap())
    expect(workers.length).toBe(2)

    setTimeout(() => {
      workers[1].onmessage?.({
        data: {
          type: 'result',
          id: workers[1].responded[0].id,
          result: { status: 'detected', corners: null, confidence: 1, width: 100, height: 80 },
        },
      })
    }, 0)
    const result = await second
    expect(result.status).toBe('detected')
  })
})

describe('warmupDetection', () => {
  it('resolves true when the worker reports ready', async () => {
    const worker = installFakeWorker()
    const promise = warmupDetection()
    setTimeout(() => {
      worker.onmessage?.({ data: { type: 'ready', id: worker.responded[0].id } })
    }, 0)
    expect(await promise).toBe(true)
  })

  it('resolves false when warmup fails', async () => {
    const worker = installFakeWorker()
    const promise = warmupDetection()
    setTimeout(() => {
      worker.onmessage?.({ data: { type: 'error', id: worker.responded[0].id, error: 'no scanner' } })
    }, 0)
    expect(await promise).toBe(false)
  })

  it('forgets the warm state when the worker crashes', async () => {
    const workers = installCountingWorkers()

    const warmup = warmupDetection()
    workers[0].onmessage?.({ data: { type: 'ready', id: workers[0].responded[0].id } })
    expect(await warmup).toBe(true)

    workers[0].onerror?.({ message: 'crashed' })

    // A crashed worker invalidates the warm state: warmup must run again,
    // on a freshly constructed worker.
    const again = warmupDetection()
    expect(workers.length).toBe(2)
    workers[1].onmessage?.({ data: { type: 'ready', id: workers[1].responded[0].id } })
    expect(await again).toBe(true)
  })
})