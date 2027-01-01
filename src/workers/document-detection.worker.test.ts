import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The worker under test is imported for its side effect (registering
// self.onmessage). scanic is mocked; the ML model fetch is stubbed to fail
// so every detection exercises the classical fallback path (a real Scanner
// instance whose scan() is gated by the test).
const h = vi.hoisted(() => ({
  scanGates: [] as Array<(result: unknown) => void>,
  scanImpl: null as null | (() => Promise<unknown>),
  calls: 0,
  active: 0,
  maxActive: 0,
}))

const CORNERS = {
  topLeft: { x: 0, y: 0 },
  topRight: { x: 10, y: 0 },
  bottomRight: { x: 10, y: 10 },
  bottomLeft: { x: 0, y: 10 },
}

vi.mock('scanic', () => ({
  Scanner: class {
    async initialize(): Promise<void> {}
    async scan(): Promise<unknown> {
      if (h.scanImpl) return h.scanImpl()
      h.calls++
      h.active++
      h.maxActive = Math.max(h.maxActive, h.active)
      const result = await new Promise((resolve) => {
        h.scanGates.push(resolve)
      })
      h.active--
      return result
    }
  },
}))

import './document-detection.worker'

type PostedMessage = { type: string; id: string }

let posted: PostedMessage[] = []

function dispatch(message: unknown): Promise<void> {
  const handler = self.onmessage as unknown as
    | ((event: { data: unknown }) => Promise<void>)
    | null
  return handler ? handler({ data: message }) : Promise.resolve()
}

function finals(): PostedMessage[] {
  return posted.filter((m) => m.type !== 'progress')
}

function fakeBitmap(): ImageBitmap {
  return { width: 1000, height: 600, close: vi.fn() } as unknown as ImageBitmap
}

function detectRequest(id: string): unknown {
  return { type: 'detect', id, bitmap: fakeBitmap() }
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  posted = []
  h.scanGates = []
  h.scanImpl = null
  h.calls = 0
  h.active = 0
  h.maxActive = 0
  // The pinned-model fetch fails (offline): handleDetect falls back to the
  // classical scanner, which is the mocked Scanner above.
  vi.stubGlobal('fetch', vi.fn(async () => {
    throw new Error('offline')
  }))
  vi.spyOn(self, 'postMessage').mockImplementation((msg) => {
    posted.push(msg as PostedMessage)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('request serialization (F-08)', () => {
  it('does not start a second scan while one is in flight', async () => {
    const first = dispatch(detectRequest('a'))
    const second = dispatch(detectRequest('b'))
    await tick()

    // A double-click retry produces two concurrent scanner.scan calls on
    // one shared scanner instance — an SDK re-entrancy assumption no code
    // or test pins (F-08). The second request must wait.
    expect(h.scanGates.length).toBe(1)

    h.scanGates[0]({ success: true, corners: CORNERS, confidence: 0.9 })
    await first
    await tick()

    expect(h.scanGates.length).toBe(2)
    h.scanGates[1]({ success: true, corners: CORNERS, confidence: 0.9 })
    await second

    expect(h.maxActive).toBe(1)
    expect(finals().map((m) => `${m.id}:${m.type}`)).toEqual(['a:result', 'b:result'])
  })
})

describe('queued cancellation (F-15)', () => {
  it('drops a queued detect cancelled before it starts instead of scanning it', async () => {
    const first = dispatch(detectRequest('a'))
    const second = dispatch(detectRequest('b'))
    await tick()
    expect(h.scanGates.length).toBe(1)

    await dispatch({ type: 'cancel', id: 'b' })
    h.scanGates[0]({ success: true, corners: CORNERS, confidence: 0.9 })
    await first
    await second
    await tick()

    expect(h.calls).toBe(1)
    expect(finals().map((m) => `${m.id}:${m.type}`)).toEqual(['a:result', 'b:error'])
  })
})

describe('failure isolation', () => {
  it('processes the next request after one fails', async () => {
    let call = 0
    h.scanImpl = async () => {
      call++
      if (call === 1) throw new Error('scan exploded')
      return { success: true, corners: CORNERS, confidence: 0.9 }
    }

    await dispatch(detectRequest('c'))
    await dispatch(detectRequest('d'))

    // A failed scan must not wedge the worker: the next request still runs.
    expect(finals().map((m) => `${m.id}:${m.type}`)).toEqual(['c:error', 'd:result'])
  })
})