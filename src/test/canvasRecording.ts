import { vi } from 'vitest'

/**
 * A recording stand-in for CanvasRenderingContext2D: every draw call is
 * captured together with the style state (filter/fill/font/align) at the
 * moment of the call, so tests can pin *what* gets painted without a real
 * canvas backend (jsdom has no 2D context).
 */
export interface RecordedCall {
  method: string
  args: unknown[]
  style: {
    filter: string
    fillStyle: string
    font: string
    textAlign: string
    textBaseline: string
  }
}

export type RecordingCtx = CanvasRenderingContext2D & {
  calls: RecordedCall[]
}

/** Deterministic font-metrics stand-in: 10 px per character. */
const CHAR_WIDTH = 10

export function makeRecordingCtx(): RecordingCtx {
  const calls: RecordedCall[] = []
  const ctx = {
    calls,
    filter: 'none',
    fillStyle: '#000000',
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    drawImage: (...args: unknown[]) =>
      calls.push({ method: 'drawImage', args, style: styleOf() }),
    fillRect: (...args: unknown[]) =>
      calls.push({ method: 'fillRect', args, style: styleOf() }),
    fillText: (...args: unknown[]) =>
      calls.push({ method: 'fillText', args, style: styleOf() }),
    clearRect: (...args: unknown[]) =>
      calls.push({ method: 'clearRect', args, style: styleOf() }),
    measureText: (text: string) => ({ width: text.length * CHAR_WIDTH }),
  }
  // Style snapshot at call time; String() normalizes the union-typed canvas
  // properties (fillStyle/textAlign/…) to the plain strings tests assert on.
  function styleOf() {
    return {
      filter: String(ctx.filter),
      fillStyle: String(ctx.fillStyle),
      font: String(ctx.font),
      textAlign: String(ctx.textAlign),
      textBaseline: String(ctx.textBaseline),
    }
  }
  return ctx as unknown as RecordingCtx
}

/**
 * Stub HTMLCanvasElement.getContext so every canvas created during the test
 * hands back a fresh recording ctx. Returns the recorders in creation order.
 */
export function installRecordingCanvas(): RecordingCtx[] {
  const recorders: RecordingCtx[] = []
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => {
    const recorder = makeRecordingCtx()
    recorders.push(recorder)
    return recorder as unknown as CanvasRenderingContext2D
  }) as unknown as typeof HTMLCanvasElement.prototype.getContext)
  return recorders
}