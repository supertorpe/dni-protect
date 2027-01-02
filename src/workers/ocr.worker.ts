/// <reference lib="webworker" />

import type { OcrResult, DetectedField, OcrPass, Quad } from '../models/types'
import { MRZ_SUGGESTION_CONFIDENCE } from '../models/constants'
import { classifyItems, decodeMrz, type MrzSourceLine } from '../services/ocr/classify'
import type { OcrRequest, OcrResponse, OcrRunRequest } from './protocol'
import { getOcrEngine } from '../services/ocr/engine'
import { mapQuadBackFromCw } from '../services/ocr/rotate'
import { downscaleForOcr } from '../services/ocr/downscale'
// The paddleocr-js input adapter needs document.createElement('canvas');
// the engine module installs the OffscreenCanvas DOM shim as a side
// effect of being imported, before any SDK evaluation (F-13).
declare const self: DedicatedWorkerGlobalScope

/** Preserve diagnostics across the wire: a bare message loses the stack
 *  and error type that make a worker failure debuggable (F-17). */
function workerError(id: string, err: unknown): Extract<OcrResponse, { type: 'error' }> {
  const base = { type: 'error' as const, id, error: err instanceof Error ? err.message : 'OCR failed' }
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

function postProgress(id: string, stage: string, percent?: number): void {
  self.postMessage({ type: 'progress', id, stage, ...(percent === undefined ? {} : { percent }) })
}

function dedupeByBoxCenter(fields: DetectedField[]): DetectedField[] {
  const seen = new Set<string>()
  const result: DetectedField[] = []
  for (const f of fields) {
    // Use rounded center as key.
    const cx = Math.round((f.box[0].x + f.box[2].x) / 2)
    const cy = Math.round((f.box[0].y + f.box[2].y) / 2)
    const key = `${cx},${cy}`
    if (!seen.has(key)) {
      seen.add(key)
      result.push(f)
    }
  }
  return result
}

function closeQuietly(...bitmaps: Array<ImageBitmap | null>): void {
  for (const b of bitmaps) {
    if (!b) continue
    try {
      b.close()
    } catch {
      /* ignore */
    }
  }
}

async function handleRun(request: OcrRunRequest): Promise<OcrResponse> {
  const { id, bitmap, side, highAccuracy } = request
  const start = Date.now()

  // Hoisted so the error path can close everything built before the failure
  // (F-12): the downscaled input and the back side's rotated copy. The
  // worker lives for the whole session, so leaked ~1600px RGBA buffers
  // accumulate across retries.
  let input: ImageBitmap | null = null
  let rotatedBitmap: ImageBitmap | null = null

  try {
    // Overall percent ranges: the model load is the long part, so its
    // download fraction (reported by the engine) fills 0..65; predict and
    // classify report only their range start (no sub-progress exists).
    postProgress(id, 'models', 0)
    const engine = await getOcrEngine(highAccuracy, (fraction) =>
      postProgress(id, 'models', Math.round(fraction * 65)),
    )

    // Downscale the OCR input to ≤1600px longest side (spec §14): a 12 MP
    // phone photo would blow the ≤10 s/image budget on single-thread WASM.
    // Boxes come back in input space; they are mapped back to the original
    // source space (sx/sy) before leaving the worker, so the editor's
    // source→corrected homography keeps working unchanged.
    const downscaled = (await downscaleForOcr(bitmap)).bitmap
    input = downscaled
    const sx = bitmap.width / downscaled.width
    const sy = bitmap.height / downscaled.height
    const toSource = (box: Quad): Quad =>
      box.map((p) => ({ x: p.x * sx, y: p.y * sy })) as Quad

    // The SDK may detach (transfer) the input during predict, so the back
    // side's rotated copy must be built before the first pass consumes it.
    if (side === 'back') {
      const { rotate90Cw } = await import('../services/ocr/rotate')
      const { canvas } = rotate90Cw(downscaled)
      rotatedBitmap = await createImageBitmap(canvas)
    }

    postProgress(id, 'predict', 65)
    const rawItems = await engine.predict(input)

    postProgress(id, 'classify', side === 'back' ? 80 : 90)
    const classified = classifyItems(rawItems, side)

    // Convert classified records to DetectedField[] with pass='normal'.
    // Labels use the fuzzy-matched canonical label when available (spec §6.4).
    const normalFields: DetectedField[] = classified.all.map((rec, idx) => ({
      id: `${id}-normal-${idx}`,
      label: rec.matchedLabel ?? rec.text,
      box: rec.box
        ? toSource(rec.box)
        : [
            { x: 0, y: 0 },
            { x: 0, y: 0 },
            { x: 0, y: 0 },
            { x: 0, y: 0 },
          ],
      text: rec.text,
      confidence: rec.score,
      side,
      pass: 'normal' as OcrPass,
    }))

    let rotatedFields: DetectedField[] = []
    let mrz: string | null = null

    // MRZ source lines (normal pass) for TD3 decoding (spec §6.4).
    const mrzSources: MrzSourceLine[] = classified.mrz.map((r) => ({
      text: r.text,
      box: r.box ? toSource(r.box) : null,
    }))
    const mrzLines = mrzSources.map((r) => r.text)
    mrz = mrzLines[0] ?? null

    // Two-pass for back: predict again on the 90°-CW rotated copy. The SDK
    // adapter accepts ImageBitmap (not OffscreenCanvas), hence the conversion
    // above (before the first pass, which may detach the input).
    if (side === 'back' && rotatedBitmap) {
      postProgress(id, 'predict', 85)
      const rotItems = await engine.predict(rotatedBitmap)
      rotatedBitmap.close()

      postProgress(id, 'classify', 95)
      const rotClassified = classifyItems(rotItems, side)

      // Map rotated boxes back to input space, then up to source space.
      rotatedFields = rotClassified.all.map((rec, idx) => {
        let box = rec.box
        if (box) {
          box = mapQuadBackFromCw(box, downscaled.width, downscaled.height)
          box = toSource(box)
        }
        return {
          id: `${id}-rotated-${idx}`,
          label: rec.matchedLabel ?? rec.text,
          box: box ?? [
            { x: 0, y: 0 },
            { x: 0, y: 0 },
            { x: 0, y: 0 },
            { x: 0, y: 0 },
          ],
          text: rec.text,
          confidence: rec.score,
          side,
          pass: 'rotated' as OcrPass,
        }
      })

      // MRZ from rotated pass (if not found in normal).
      if (!mrz) {
        const rotMrzLines = rotClassified.mrz.map((r) => r.text)
        mrz = rotMrzLines[0] ?? null
        for (const r of rotClassified.mrz) {
          mrzSources.push({ text: r.text, box: r.box ? toSource(r.box) : null })
        }
      }
    }

    // Merge and dedupe.
    const merged = dedupeByBoxCenter([...normalFields, ...rotatedFields])

    // MRZ-decoded fields as an extra suggestion source (spec §6.4): DNI
    // number, birth date, sex, expiry, nationality — each gated on its
    // ICAO check digit, positioned at the MRZ line's box.
    const decodedMrz = decodeMrz(mrzSources)
    if (decodedMrz) {
      const box = decodedMrz.box
      if (box) {
        const push = (label: string, text: string | null) => {
          if (!text) return
          merged.push({
            id: `${id}-mrz-${label}`,
            label: `MRZ ${label}`,
            box,
            text,
            confidence: MRZ_SUGGESTION_CONFIDENCE,
            side,
            pass: 'normal' as OcrPass,
          })
        }
        push('DNI', decodedMrz.documentNumber)
        push('NACIMIENTO', decodedMrz.birthDate)
        push('SEXO', decodedMrz.sex)
        push('VALIDEZ', decodedMrz.expiryDate)
        push('NACIONALIDAD', decodedMrz.nationality)
      }
    }

    const result: OcrResult = {
      fields: merged,
      mrz,
      pass: side === 'back' ? 'rotated' : 'normal',
      durationMs: Date.now() - start,
    }

    // Close bitmaps after use: the (possibly downscaled) input we predicted
    // against, and the received source clone. They are the same object when
    // no downscale happened; the second close is a harmless no-op/throw.
    closeQuietly(downscaled, bitmap)

    return { type: 'result', id, result }
  } catch (err) {
    // F-12: close everything built before the failure — the received
    // bitmap, the downscaled input, and the rotated copy if it was built.
    // The old error path closed only the received bitmap, leaking the
    // rest for the whole session.
    closeQuietly(bitmap, input, rotatedBitmap)
    return workerError(id, err)
  }
}

// Request serialization (F-08): the engine is a single cached PaddleOCR
// instance, and the service layer admits multiple concurrent ids (e.g.
// capturing the back side while front-side OCR still runs). Two concurrent
// predict calls would rest on an SDK re-entrancy assumption no code or test
// pins, so each run chains onto the previous one and starts only after it
// settles. A failed run must not wedge the queue: handleRun catches
// internally, and the .catch guard keeps the chain alive against anything
// unexpected (e.g. a postMessage failure).
let runQueue: Promise<unknown> = Promise.resolve()
// Ids cancelled while still queued (F-15): dropped at dequeue time instead
// of running after the caller has already given up on them.
const cancelled = new Set<string>()

self.onmessage = async (event: MessageEvent<OcrRequest>) => {
  const data = event.data
  if (!data) return
  if (data.type === 'cancel') {
    cancelled.add(data.id)
    return
  }
  if (data.type === 'warmup') {
    const run = runQueue.then(async () => {
      if (cancelled.delete(data.id)) {
        self.postMessage(workerError(data.id, new Error('OCR request cancelled')))
        return
      }
      try {
        await getOcrEngine(data.highAccuracy)
        self.postMessage({ type: 'ready', id: data.id } satisfies OcrResponse)
      } catch (err) {
        self.postMessage(workerError(data.id, err))
      }
    })
    runQueue = run.catch(() => undefined)
    await run
    return
  }
  if (data.type !== 'run') return
  const run = runQueue.then(async () => {
    if (cancelled.delete(data.id)) {
      try {
        data.bitmap.close()
      } catch {
        /* ignore */
      }
      self.postMessage(workerError(data.id, new Error('OCR request cancelled')))
      return
    }
    const response = await handleRun(data)
    self.postMessage(response)
  })
  runQueue = run.catch(() => undefined)
  await run
}