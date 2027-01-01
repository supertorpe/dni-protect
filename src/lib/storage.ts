const memory = new Map<string, string>()
// Tombstones for keys removed this session: localStorage.removeItem can
// fail (private browsing / quota) while the removal must still be visible
// to subsequent reads (F-24).
const removed = new Set<string>()

export function safeGetItem(key: string): string | null {
  // Session state wins: a write may have failed to persist, in which case
  // localStorage would serve a stale value from an earlier session while
  // the write went to the memory mirror — reads and writes must not
  // diverge (F-24).
  if (removed.has(key)) return null
  if (memory.has(key)) return memory.get(key)!
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function safeSetItem(key: string, value: string): void {
  // Write-through: the mirror always holds the session value, so a failed
  // persist still reads back correctly.
  memory.set(key, value)
  removed.delete(key)
  try {
    localStorage.setItem(key, value)
  } catch {
    // Persistence failed; the mirror above already holds the session value.
  }
}

export function safeRemoveItem(key: string): void {
  memory.delete(key)
  removed.add(key)
  try {
    localStorage.removeItem(key)
  } catch {
    // Persistence failed; the tombstone keeps subsequent reads null.
  }
}