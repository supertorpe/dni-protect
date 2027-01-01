import type { DetectionResult } from '../models/detection'
import { WORKER_REQUEST_TIMEOUT_MS } from '../models/constants'
import type { DetectionResponse } from '../workers/protocol'
import { WorkerChannel } from './workerClient'

/**
 * Typed detection failure (F-19): detection joins OCR and capture on the
 * throw convention — worker errors, timeouts and postMessage failures
 * reject with this instead of resolving a `status: 'error'` sentinel whose
 * raw English `message` no UI ever displayed. `applyDetection`'s catch is
 * the single error path, surfacing the localized banner.
 */
export class DetectionError extends Error {
  code?: string
  constructor(message: string, opts: { name?: string; stack?: string; code?: string } = {}) {
    super(message)
    this.name = opts.name ?? 'DetectionError'
    if (opts.stack) this.stack = opts.stack
    if (opts.code !== undefined) this.code = opts.code
  }
}

/** Rebuild a DetectionError from a worker error response (F-17 diagnostics). */
function fromWorkerError(data: Extract<DetectionResponse, { type: 'error' }>): DetectionError {
  return new DetectionError(data.error, { name: data.name, stack: data.stack, code: data.code })
}

let nextId = 0
let warmed = false

const channel = new WorkerChannel<DetectionResponse>({
  createWorker: () =>
    new Worker(new URL('../workers/document-detection.worker.ts', import.meta.url), { type: 'module' }),
  failureMessage: 'Detection worker failed',
  errorResponse: (id, error) => ({ type: 'error', id, error }),
  onCrash: () => {
    warmed = false
  },
})

export function cancelDetection(): void {
  warmed = false
  channel.terminate((id, handler) => handler({ type: 'error', id, error: 'Detection cancelled' }))
}

export function warmupDetection(): Promise<boolean> {
  if (warmed) return Promise.resolve(true)
  if (typeof Worker === 'undefined') return Promise.resolve(false)
  const w = channel.getWorker()
  return new Promise<boolean>((resolve) => {
    const id = `warmup-${Date.now()}-${nextId++}`
    channel.register(id, (data) => {
      if (data.type === 'ready') {
        warmed = true
        resolve(true)
      } else if (data.type === 'error') {
        resolve(false)
      }
    })
    try {
      w.postMessage({ type: 'warmup', id })
    } catch {
      channel.unregister(id)
      resolve(false)
    }
  })
}

export async function detectDocument(bitmap: ImageBitmap, timeoutMs = WORKER_REQUEST_TIMEOUT_MS): Promise<DetectionResult> {
  if (typeof Worker === 'undefined') {
    throw new DetectionError('Detection not supported')
  }

  const id = `detect-${Date.now()}-${nextId++}`
  const w = channel.getWorker()

  return new Promise<DetectionResult>((resolve, reject) => {
    const timeout = setTimeout(() => {
      if (!channel.has(id)) return
      channel.unregister(id)
      // Drop the request from the worker's queue too (F-15); do not
      // terminate the worker — it may still be loading scanic.
      channel.cancel(id)
      reject(new DetectionError('Detection timed out'))
    }, timeoutMs)

    channel.register(id, (data) => {
      clearTimeout(timeout)
      if (data.type === 'result') resolve(data.result)
      else if (data.type === 'error') reject(fromWorkerError(data))
      else reject(new DetectionError('Detection failed'))
    })
    try {
      // Clone, do NOT transfer: applyDetection keeps using this bitmap
      // afterwards (cropDocument + OCR re-runs). A transfer would detach it.
      w.postMessage({ type: 'detect', id, bitmap })
    } catch (err) {
      clearTimeout(timeout)
      channel.unregister(id)
      try {
        bitmap.close()
      } catch {
        /* ignore */
      }
      reject(new DetectionError(err instanceof Error ? err.message : 'Detection failed'))
    }
  })
}
