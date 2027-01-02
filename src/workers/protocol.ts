import type { DetectionResult } from '../models/detection'
import type { OcrResult, Side } from '../models/types'

/** Shared error payload both workers post; diagnostics preserved (F-17). */
export interface WorkerErrorData {
  type: 'error'
  id: string
  error: string
  name?: string
  stack?: string
  code?: string
}

// --- OCR worker ---

export type OcrRunRequest = {
  type: 'run'
  id: string
  bitmap: ImageBitmap
  side: Side
  highAccuracy: boolean
}

export type OcrWarmupRequest = { type: 'warmup'; id: string; highAccuracy: boolean }

export type OcrRequest = OcrRunRequest | OcrWarmupRequest | CancelRequest

/** Ask the worker to drop a still-queued request (F-15). A run already
 *  inside the SDK cannot be aborted (no AbortSignal primitive); the
 *  service unregisters first, so its late response is dropped. */
export type CancelRequest = { type: 'cancel'; id: string }

export type OcrResponse =
  | { type: 'progress'; id: string; stage: string; /** Overall 0..100, when known. */ percent?: number }
  | { type: 'result'; id: string; result: OcrResult }
  | { type: 'ready'; id: string }
  | WorkerErrorData

// --- Document-detection worker ---

export type DetectRequest = { type: 'detect'; id: string; bitmap: ImageBitmap }
export type WarmupRequest = { type: 'warmup'; id: string }

export type DetectionRequest = DetectRequest | WarmupRequest | CancelRequest

export type DetectionResponse =
  | { type: 'result'; id: string; result: DetectionResult }
  | WorkerErrorData
  | { type: 'ready'; id: string }
