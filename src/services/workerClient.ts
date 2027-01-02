/**
 * Shared main-thread worker plumbing (F-11): one singleton Worker per
 * channel, an id-correlated pending map, and crash handling that settles
 * every in-flight request with a synthetic error and drops the dead worker
 * so the next request constructs a fresh one. Services supply only the
 * worker factory, the wire error shape, and any side-channel messages
 * (progress stages, warmup readiness) that must not settle a request.
 */
interface WorkerChannelOptions<Settlement> {
  createWorker: () => Worker
  failureMessage: string
  /** Synthetic error response used to settle pending requests on crash. */
  errorResponse: (id: string, message: string) => Settlement
  /** Return true when the message is a side-channel one (not a settlement). */
  onUnsolicited?: (data: Settlement) => boolean
  /** Called when the worker crashes, before pending requests settle. */
  onCrash?: () => void
}

export class WorkerChannel<Settlement> {
  private worker: Worker | null = null
  private readonly pending = new Map<string, (data: Settlement) => void>()
  private readonly options: WorkerChannelOptions<Settlement>

  constructor(options: WorkerChannelOptions<Settlement>) {
    this.options = options
  }

  getWorker(): Worker {
    if (this.worker) return this.worker
    const worker = this.options.createWorker()
    worker.onmessage = (event: MessageEvent<Settlement>) => {
      const data = event.data
      if (!data) return
      if (this.options.onUnsolicited?.(data)) return
      const id = (data as { id?: unknown }).id
      if (typeof id !== 'string') return
      const settle = this.pending.get(id)
      if (!settle) return
      this.pending.delete(id)
      settle(data)
    }
    worker.onerror = (event) => {
      const message = event.message || this.options.failureMessage
      this.options.onCrash?.()
      for (const [id, settle] of [...this.pending]) {
        settle(this.options.errorResponse(id, message))
      }
      this.pending.clear()
      worker.terminate()
      if (this.worker === worker) this.worker = null
    }
    this.worker = worker
    return worker
  }

  /** Ask the worker to drop a still-queued request (F-15). No-op when no
   *  worker is alive — there is nothing queued to cancel. */
  cancel(id: string): void {
    try {
      this.worker?.postMessage({ type: 'cancel', id })
    } catch {
      /* worker already gone: nothing to cancel */
    }
  }

  register(id: string, settle: (data: Settlement) => void): void {
    this.pending.set(id, settle)
  }

  unregister(id: string): void {
    this.pending.delete(id)
  }

  has(id: string): boolean {
    return this.pending.has(id)
  }

  /** Terminate the worker and settle every pending request via `settle`. */
  terminate(settle: (id: string, handler: (data: Settlement) => void) => void): void {
    if (this.worker) {
      this.worker.terminate()
      this.worker = null
    }
    for (const [id, handler] of [...this.pending]) {
      settle(id, handler)
    }
    this.pending.clear()
  }

  /**
   * Settle and clear every pending request without terminating the worker.
   * Used to drop in-flight work (e.g. wizard reset) while keeping the
   * worker — and its loaded engine/models — warm for the next run.
   */
  cancelAll(settle: (id: string, handler: (data: Settlement) => void) => void): void {
    for (const [id, handler] of [...this.pending]) {
      try {
        this.worker?.postMessage({ type: 'cancel', id })
      } catch {
        /* worker already gone: nothing to cancel */
      }
      settle(id, handler)
    }
    this.pending.clear()
  }
}
