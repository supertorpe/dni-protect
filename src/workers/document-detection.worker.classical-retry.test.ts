import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Isolated module state (one import per test file): the classical scanner
// fails to initialize once, then succeeds. The ML fetch is stubbed to fail
// (offline), so every detection falls back to the classical scanner.
const h = vi.hoisted(() => ({
  failNextInit: false,
  initCalls: 0,
}))

const CORNERS = {
  topLeft: { x: 0, y: 0 },
  topRight: { x: 10, y: 0 },
  bottomRight: { x: 10, y: 10 },
  bottomLeft: { x: 0, y: 10 },
}

vi.mock('scanic', () => ({
  Scanner: class {
    async initialize(): Promise<void> {
      h.initCalls++
      if (h.failNextInit) {
        h.failNextInit = false
        throw new Error('classical init exploded')
      }
    }
    async scan(): Promise<unknown> {
      return { success: true, corners: CORNERS, confidence: 0.9 }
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

beforeEach(() => {
  posted = []
  h.failNextInit = true
  h.initCalls = 0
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

describe('classical scanner initialization', () => {
  it('retries initialization after a transient failure instead of caching the rejection', async () => {
    await dispatch({ type: 'detect', id: 'a', bitmap: fakeBitmap() })
    expect(finals().map((m) => `${m.id}:${m.type}`)).toEqual(['a:error'])

    // The next detection must re-attempt initialize() and succeed, not
    // re-await the first rejected promise for the worker's lifetime.
    await dispatch({ type: 'detect', id: 'b', bitmap: fakeBitmap() })
    expect(finals().map((m) => `${m.id}:${m.type}`)).toEqual(['a:error', 'b:result'])
    expect(h.initCalls).toBe(2)
  })
})
