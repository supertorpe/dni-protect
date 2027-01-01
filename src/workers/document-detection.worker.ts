/// <reference lib="webworker" />

import { Scanner } from 'scanic'
import type { Quad } from '../models/types'
import { SCANIC_ML_BASE_URL, SCANIC_ML_PINS } from '../services/detection/modelPins'
import { DETECTION_MAX_PROCESSING_DIMENSION } from '../models/constants'
import type { DetectionRequest, DetectionResponse, DetectRequest } from './protocol'

declare const self: DedicatedWorkerGlobalScope

/** Preserve diagnostics across the wire (F-17): name/stack/code are
 *  dropped by a bare message, leaving only an undebuggable string. */
function workerError(id: string, err: unknown, fallback = 'Detection failed'): Extract<DetectionResponse, { type: 'error' }> {
  const base = { type: 'error' as const, id, error: err instanceof Error ? err.message : fallback }
  if (err instanceof Error) {
    const code = (err as Error & { code?: unknown }).code
    return {
      ...base,
      ...(err.name ? { name: err.name } : {}),
      ...(err.stack ? { stack: err.stack } : {}),
      ...(typeof code === 'string' ? { code } : {}),
    }
  }
  return base
}

/** Raised when a pinned asset fails its digest check. Never falls back. */
export class IntegrityError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'IntegrityError'
  }
}

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/**
 * Fetch the DocCornerNet model from our own origin and verify it against the
 * pin before handing the bytes to scanic (modelBytes skips its fetch).
 */
/** Fetch one pinned asset and verify its SHA-256 before it is trusted.
 *  A mismatch throws IntegrityError, which handleDetect rethrows instead
 *  of falling back to the classical scanner. */
async function fetchVerifiedBytes(file: string): Promise<Uint8Array> {
  const res = await fetch(`${SCANIC_ML_BASE_URL}${file}`)
  if (!res.ok) {
    throw new Error(`scanic asset fetch failed (${res.status})`)
  }
  const bytes = new Uint8Array(await res.arrayBuffer())
  if ((await sha256Hex(bytes)) !== SCANIC_ML_PINS[file]) {
    throw new IntegrityError(`scanic asset integrity check failed (${file})`)
  }
  return bytes
}

async function fetchVerifiedModel(): Promise<Uint8Array> {
  return fetchVerifiedBytes('doccornernet_lean.ort')
}

let mlScannerPromise: Promise<Scanner> | null = null
let classicalScannerPromise: Promise<Scanner> | null = null

async function getMlScanner(): Promise<Scanner> {
  if (!mlScannerPromise) {
    const promise = (async () => {
      // Verify the model and both ORT wasm glue files at runtime (S:F-2):
      // the build test pins them only against public/, while the worker
      // loads them through the NetworkFirst cache — a tampered cached
      // copy must fail here, before any Scanner is constructed. scanic
      // has no byte-injection API for the glue (only modelBytes), so
      // pre-verifying the fetched bytes is the strongest check available;
      // ORT then re-fetches from the same cache.
      const modelBytes = await fetchVerifiedModel()
      await Promise.all([
        fetchVerifiedBytes('ort-wasm-simd-threaded.mjs'),
        fetchVerifiedBytes('ort-wasm-simd-threaded.wasm'),
      ])
      const scanner = new Scanner({
        mode: 'detect',
        maxProcessingDimension: DETECTION_MAX_PROCESSING_DIMENSION,
        detector: 'ml',
        ml: {
          assetBaseUrl: SCANIC_ML_BASE_URL,
          wasmPaths: SCANIC_ML_BASE_URL,
          modelBytes,
        },
      })
      await scanner.initialize()
      return scanner
    })()
    // Allow a later retry after a transient failure (never after IntegrityError).
    promise.catch((err) => {
      if (!(err instanceof IntegrityError)) mlScannerPromise = null
    })
    mlScannerPromise = promise
  }
  return mlScannerPromise
}

function getClassicalScanner(): Promise<Scanner> {
  if (!classicalScannerPromise) {
    const promise = (async () => {
      const scanner = new Scanner({ mode: 'detect', maxProcessingDimension: DETECTION_MAX_PROCESSING_DIMENSION })
      await scanner.initialize()
      return scanner
    })()
    // Allow a later retry after a transient failure instead of caching the
    // rejected promise for the worker's lifetime. Unlike the ML path there
    // is no IntegrityError distinction: no pin verification happens here.
    promise.catch(() => {
      classicalScannerPromise = null
    })
    classicalScannerPromise = promise
  }
  return classicalScannerPromise
}

function toQuad(corners: {
  topLeft: { x: number; y: number }
  topRight: { x: number; y: number }
  bottomRight: { x: number; y: number }
  bottomLeft: { x: number; y: number }
}): Quad {
  return [corners.topLeft, corners.topRight, corners.bottomRight, corners.bottomLeft]
}

async function handleDetect(request: DetectRequest): Promise<DetectionResponse> {
  const { id, bitmap } = request
  try {
    const width = bitmap.width
    const height = bitmap.height

    let result: Awaited<ReturnType<Scanner['scan']>>
    try {
      // ML detector: robust on low-contrast photos (DNI cards on white).
      const scanner = await getMlScanner()
      result = await scanner.scan(bitmap, { mode: 'detect', detector: 'ml' })
    } catch (err) {
      if (err instanceof IntegrityError) throw err
      // Runtime failure of the ML path: fall back to classical for this run.
      const scanner = await getClassicalScanner()
      result = await scanner.scan(bitmap, { mode: 'detect' })
    }

    try {
      bitmap.close()
    } catch {
      /* ignore */
    }

    if (result.success && result.corners) {
      return {
        type: 'result',
        id,
        result: {
          status: 'detected',
          corners: toQuad(result.corners),
          confidence: typeof result.confidence === 'number' ? result.confidence : 1,
          width,
          height,
        },
      }
    }

    return {
      type: 'result',
      id,
      result: {
        status: 'not-found',
        corners: null,
        confidence: typeof result.confidence === 'number' ? result.confidence : 0,
        width,
        height,
        message: result.message,
      },
    }
  } catch (err) {
    try {
      bitmap.close()
    } catch {
      /* ignore */
    }
    return workerError(id, err)
  }
}

// Request serialization (F-08): the scanner instance is shared and the
// service layer admits multiple concurrent ids (double-click retry → two
// concurrent scan calls). scanic's re-entrancy is an assumption no code or
// test pins, so detect runs chain onto the previous one; warmup stays
// outside the queue (it only initializes the shared scanner promise and
// never calls scan). A failed run must not wedge the queue.
let detectQueue: Promise<unknown> = Promise.resolve()
// Ids cancelled while still queued (F-15): dropped at dequeue time.
const cancelled = new Set<string>()

self.onmessage = async (event: MessageEvent<DetectionRequest>) => {
  const data = event.data
  if (!data) return
  if (data.type === 'cancel') {
    cancelled.add(data.id)
    return
  }
  if (data.type === 'warmup') {
    try {
      await getMlScanner()
      self.postMessage({ type: 'ready', id: data.id })
    } catch (err) {
      self.postMessage(workerError(data.id, err, 'Scanner failed to load'))
    }
    return
  }
  if (data.type === 'detect') {
    const run = detectQueue.then(async () => {
      if (cancelled.delete(data.id)) {
        try {
          data.bitmap.close()
        } catch {
          /* ignore */
        }
        self.postMessage(workerError(data.id, new Error('Detection request cancelled')))
        return
      }
      const response = await handleDetect(data)
      self.postMessage(response)
    })
    detectQueue = run.catch(() => undefined)
    await run
  }
}