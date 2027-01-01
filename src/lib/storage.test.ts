import { afterEach, describe, expect, it, vi } from 'vitest'
import { safeGetItem, safeSetItem, safeRemoveItem } from './storage'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('storage wrappers — mixed-mode persistence (F-24)', () => {
  it('reads back a session write when setItem fails but getItem works', () => {
    // The common private-browsing mode: getItem succeeds (serving a stale
    // or null value) while setItem throws into the memory mirror. Reads
    // must see the session value, not the stale localStorage one.
    vi.stubGlobal('localStorage', {
      getItem: () => 'stale-from-earlier-session',
      setItem: () => {
        throw new Error('quota exceeded')
      },
      removeItem: () => {},
    })

    safeSetItem('mixed-key', 'session-value')
    expect(safeGetItem('mixed-key')).toBe('session-value')
  })

  it('reads null after a removal whose removeItem failed', () => {
    // removeItem can fail in the same mixed mode; the tombstone must keep
    // the key invisible afterwards.
    vi.stubGlobal('localStorage', {
      getItem: () => 'persisted-value',
      setItem: () => {},
      removeItem: () => {
        throw new Error('quota exceeded')
      },
    })

    safeRemoveItem('removed-key')
    expect(safeGetItem('removed-key')).toBeNull()
  })

  it('reads persisted values for keys never touched this session', () => {
    // At startup nothing is in the mirror: reads must still fall through
    // to localStorage so settings from earlier sessions load.
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => (key === 'startup-key' ? 'persisted' : null),
      setItem: () => {},
      removeItem: () => {},
    })

    expect(safeGetItem('startup-key')).toBe('persisted')
  })

  it('keeps round-tripping through a working localStorage', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    })

    safeSetItem('round-key', 'round-value')
    expect(safeGetItem('round-key')).toBe('round-value')
    safeRemoveItem('round-key')
    expect(safeGetItem('round-key')).toBeNull()
  })
})