import { afterEach, describe, expect, it, vi } from 'vitest'

// Regression test for the blank-canvas E2E bug: applyDetection keeps using the
// same ImageBitmap after detection (cropDocument + OCR). If the service
// TRANSFERS the bitmap to the worker, the main-thread reference is detached
// and every later drawImage/ocr call throws. postMessage must clone instead.
describe('document-detection.service bitmap transfer', () => {
  let posted: Array<{ data: { id: string }; transfer: unknown[] }>
  let worker: {
    onmessage: ((e: MessageEvent) => void) | null
    onerror: ((e: MessageEvent) => void) | null
    postMessage: (data: unknown, transfer?: unknown[]) => void
    terminate: () => void
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('clones the bitmap instead of transferring it', async () => {
    posted = []
    worker = {
      onmessage: null,
      onerror: null,
      postMessage: (data, transfer) => {
        posted.push({ data: data as { id: string }, transfer: transfer ?? [] })
      },
      terminate: () => {},
    }
    vi.stubGlobal('Worker', vi.fn(function () {
      return worker
    }))
    vi.resetModules()

    const { detectDocument } = await import('./document-detection.service')
    const bitmap = { width: 100, height: 60, close() {} } as unknown as ImageBitmap

    const promise = detectDocument(bitmap)

    expect(posted.length).toBe(1)
    // The transfer list must be empty so the main thread keeps a valid bitmap.
    expect(posted[0].transfer).toEqual([])
    expect(posted[0].data).toBeDefined()

    // Settle the promise.
    worker.onmessage?.({
      data: {
        type: 'result',
        id: posted[0].data.id,
        result: {
          status: 'not-found',
          corners: null,
          confidence: 0,
          width: 100,
          height: 60,
        },
      },
    } as MessageEvent)

    const result = await promise
    expect(result.status).toBe('not-found')
  })
})

describe('ocr.service bitmap transfer', () => {
  let posted: Array<{ data: { id: string }; transfer: unknown[] }>
  let worker: {
    onmessage: ((e: MessageEvent) => void) | null
    onerror: ((e: MessageEvent) => void) | null
    postMessage: (data: unknown, transfer?: unknown[]) => void
    terminate: () => void
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('clones the bitmap instead of transferring it', async () => {
    posted = []
    worker = {
      onmessage: null,
      onerror: null,
      postMessage: (data, transfer) => {
        posted.push({ data: data as { id: string }, transfer: transfer ?? [] })
      },
      terminate: () => {},
    }
    vi.stubGlobal('Worker', vi.fn(function () {
      return worker
    }))
    vi.resetModules()

    const { runOcr } = await import('./ocr/ocr.service')
    const bitmap = { width: 100, height: 60, close() {} } as unknown as ImageBitmap

    const promise = runOcr(bitmap, 'front', { highAccuracy: false })

    expect(posted.length).toBe(1)
    expect(posted[0].transfer).toEqual([])

    worker.onmessage?.({
      data: {
        type: 'result',
        id: posted[0].data.id,
        result: { fields: [], mrz: null, pass: 'normal', durationMs: 1 },
      },
    } as MessageEvent)

    const result = await promise
    expect(result.fields).toEqual([])
  })
})