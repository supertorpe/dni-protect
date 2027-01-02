import type { OcrResult, Side } from '../../models/types'
import { WORKER_REQUEST_TIMEOUT_MS } from '../../models/constants'
import type { OcrResponse } from '../../workers/protocol'
import { WorkerChannel } from '../workerClient'

/** Rebuild an Error from a worker error response, restoring the
 *  name/stack/code the wire carried (F-17). */
function fromWorkerError(data: Extract<OcrResponse, { type: 'error' }>): Error {
  const err = new Error(data.error)
  if (data.name) err.name = data.name
  if (data.stack) err.stack = data.stack
  if (data.code !== undefined) (err as Error & { code?: string }).code = data.code
  return err
}

/**
 * Synthetic settlement for requests dropped by terminateOcr(): never sent
 * over the wire, only produced on the main thread when the worker is torn
 * down (tier toggle / reset).
 */
type TerminatedSettlement = { type: 'terminated' }

type OcrSettlement = OcrResponse | TerminatedSettlement

/** Error surfaced to callers whose request was dropped by terminateOcr(). */
export const OCR_TERMINATED = 'OCR terminated'

/**
 * Typed marker for expected OCR termination (F-26): consumers discriminate
 * with `instanceof` instead of comparing err.message against a string —
 * a reworded message can no longer silently misclassify a termination as
 * a real failure.
 */
export class OcrTerminatedError extends Error {
  constructor() {
    super(OCR_TERMINATED)
    this.name = 'OcrTerminatedError'
  }
}

let nextId = 0
const progressCallbacks = new Map<string, (stage: string, percent?: number) => void>()

const channel = new WorkerChannel<OcrSettlement>({
  createWorker: () =>
    new Worker(new URL('../../workers/ocr.worker.ts', import.meta.url), { type: 'module' }),
  failureMessage: 'OCR worker failed',
  errorResponse: (id, error) => ({ type: 'error', id, error }),
  onUnsolicited: (data) => {
    if (data.type !== 'progress') return false
    progressCallbacks.get(data.id)?.(data.stage, data.percent)
    return true
  },
  onCrash: () => progressCallbacks.clear(),
})

/**
 * Run OCR on a bitmap. For the back side, the worker performs two passes
 * (normal + 90° CW rotation) to read the vertical EQUIPO number.
 *
 * `onProgress` is called with stage names: 'models', 'predict', 'classify',
 * plus an overall 0..100 percentage when the worker knows it (real download
 * progress during 'models'; stage range starts otherwise).
 * `timeoutMs` bounds how long a request may wait for a response; the worker
 * is NOT terminated on timeout (it may still be loading models), but the
 * request settles so callers never hang on a silent worker (F-06).
 */
export async function runOcr(
  bitmap: ImageBitmap,
  side: Side,
  opts: {
    highAccuracy: boolean
    onProgress?: (stage: string, percent?: number) => void
    timeoutMs?: number
  },
): Promise<OcrResult> {
  if (typeof Worker === 'undefined') {
    throw new Error('OCR not supported (Worker unavailable)')
  }

  const id = `ocr-${Date.now()}-${nextId++}`
  const w = channel.getWorker()

  if (opts.onProgress) {
    progressCallbacks.set(id, opts.onProgress)
  }

  return new Promise<OcrResult>((resolve, reject) => {
    const timeout = setTimeout(() => {
      if (!channel.has(id)) return
      channel.unregister(id)
      progressCallbacks.delete(id)
      // Drop the request from the worker's queue too (F-15): settling the
      // caller alone left it serializing the next request behind the stale
      // one. A run already inside the SDK cannot be aborted; its late
      // response is dropped by the unregistration above.
      channel.cancel(id)
      reject(new Error('OCR timed out'))
    }, opts.timeoutMs ?? WORKER_REQUEST_TIMEOUT_MS)

    channel.register(id, (data) => {
      clearTimeout(timeout)
      progressCallbacks.delete(id)
      if (data.type === 'result') {
        resolve(data.result)
      } else if (data.type === 'terminated') {
        reject(new OcrTerminatedError())
      } else if (data.type === 'error') {
        reject(fromWorkerError(data))
      } else {
        reject(new Error('OCR failed'))
      }
    })
    try {
      // Clone, do NOT transfer: the main thread keeps the bitmap for the
      // corrected-canvas crop and for OCR re-runs (high-accuracy toggle).
      w.postMessage({ type: 'run', id, bitmap, side, highAccuracy: opts.highAccuracy })
    } catch (err) {
      clearTimeout(timeout)
      channel.unregister(id)
      progressCallbacks.delete(id)
      try {
        bitmap.close()
      } catch {
        /* ignore */
      }
      const message = err instanceof Error ? err.message : 'OCR failed'
      reject(new Error(message))
    }
  })
}

/**
 * Terminate the OCR worker and clean up state.
 * Call this when settings change (e.g. highAccuracy toggle) or on teardown.
 *
 * Every in-flight request is settled (rejected with OcrTerminatedError)
 * BEFORE the maps are cleared: a terminated worker never delivers their
 * responses, so leaving the promises dangling would hang callers forever —
 * and with them the bitmaps and crop results they hold.
 */
export function terminateOcr(): void {
  channel.terminate((_id, handler) => handler({ type: 'terminated' }))
  progressCallbacks.clear()
}

/**
 * Cancel in-flight OCR requests but keep the worker (and its loaded
 * engine/models) alive. Used on wizard reset so the next capture can reuse
 * the warm worker instead of re-downloading bundles/models.
 */
export function cancelOcr(): void {
  channel.cancelAll((_id, handler) => handler({ type: 'terminated' }))
  progressCallbacks.clear()
}

/**
 * Warm the OCR worker/engine in the background (downloads JS bundle + models).
 * Fire-and-forget: errors are ignored because the real OCR run will surface
 * them later.
 */
export function warmOcr(highAccuracy = false): void {
  if (typeof Worker === 'undefined') return
  const id = `ocr-warm-${Date.now()}-${nextId++}`
  const w = channel.getWorker()
  channel.register(id, () => {
    /* ready/error — nothing to do */
  })
  try {
    w.postMessage({ type: 'warmup', id, highAccuracy })
  } catch {
    channel.unregister(id)
  }
}
