import { afterEach, describe, expect, it, vi } from 'vitest'
import { safeGetItem, safeRemoveItem, safeSetItem } from '../lib/storage'
import { SETTINGS_KEY, SETTINGS_VERSION, defaultSettings, loadSettings, saveSettings } from './settings'

afterEach(() => {
  vi.unstubAllGlobals()
  try {
    localStorage.clear()
  } catch {
    // stubbed storage may lack clear(); ignore
  }
})

describe('storage wrappers', () => {
  it('round-trips values through localStorage', () => {
    safeSetItem('k', 'v')
    expect(safeGetItem('k')).toBe('v')
    safeRemoveItem('k')
    expect(safeGetItem('k')).toBeNull()
  })

  it('degrades to an in-memory map when localStorage throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
      removeItem: () => {
        throw new Error('denied')
      },
    })
    // Module-level fallback must survive the throw and keep values.
    safeSetItem('fallback-key', 'fallback-value')
    expect(safeGetItem('fallback-key')).toBe('fallback-value')
  })
})

describe('settings', () => {
  it('defaults match the documented values', () => {
    const s = defaultSettings()
    expect(s.theme).toBe('light')
    expect(s.highAccuracy).toBe(false)
    expect(s.bwDefault).toBe(true)
    expect(s.watermarkDefault).toBe(true)
    expect(['es', 'ca', 'gl', 'eu']).toContain(s.locale)
  })

  it('falls back to defaults on corrupted JSON without throwing', () => {
    localStorage.setItem(SETTINGS_KEY, '{{{not json')
    expect(loadSettings()).toEqual(defaultSettings())
  })

  it('replaces an unknown locale with es', () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...defaultSettings(), locale: 'xx' }))
    expect(loadSettings().locale).toBe('es')
  })

  it('loads a bare (unversioned) stored record', () => {
    // Stored records written before any versioning must still load.
    safeSetItem(
      SETTINGS_KEY,
      JSON.stringify({ locale: 'ca', theme: 'dark', highAccuracy: true, bwDefault: false, watermarkDefault: false }),
    )
    const loaded = loadSettings()
    expect(loaded.locale).toBe('ca')
    expect(loaded.theme).toBe('dark')
    expect(loaded.highAccuracy).toBe(true)
    expect(loaded.bwDefault).toBe(false)
  })

  it('round-trips valid settings through save/load', () => {
    const s = { ...defaultSettings(), locale: 'gl' as const, theme: 'dark' as const, highAccuracy: true }
    saveSettings(s)
    expect(loadSettings()).toEqual(s)
  })

  it('writes the current version on save and strips it on load', () => {
    const s = { ...defaultSettings(), locale: 'eu' as const }
    saveSettings(s)
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY)!).version).toBe(SETTINGS_VERSION)
    expect(loadSettings()).toEqual(s)
  })

  it('migrates the legacy theme-chosen marker into themeExplicit', () => {
    safeSetItem(
      SETTINGS_KEY,
      JSON.stringify({ locale: 'es', theme: 'dark', highAccuracy: false, bwDefault: true, watermarkDefault: true }),
    )
    safeSetItem('dni-protect.theme-chosen', 'true')
    expect(loadSettings().themeExplicit).toBe(true)
  })

  it('loads a versioned record and coerces known fields', () => {
    safeSetItem(
      SETTINGS_KEY,
      JSON.stringify({ version: 99, locale: 'gl', theme: 'dark', highAccuracy: true, bwDefault: true, watermarkDefault: false }),
    )
    expect(loadSettings()).toMatchObject({ locale: 'gl', theme: 'dark', highAccuracy: true, watermarkDefault: false })
  })

  it('detectLocale picks the first supported language', () => {
    Object.defineProperty(navigator, 'languages', { value: ['ca', 'es'], configurable: true })
    // detectLocale runs inside defaultSettings; a fresh module state is not
    // needed because it reads navigator at call time.
    expect(defaultSettings().locale).toBe('ca')
  })

  it('detectLocale falls back to es when no supported language is present', () => {
    Object.defineProperty(navigator, 'languages', { value: ['fr', 'de'], configurable: true })
    expect(defaultSettings().locale).toBe('es')
  })

  it('detectLocale falls back to es when the language list is empty', () => {
    Object.defineProperty(navigator, 'languages', { value: [], configurable: true })
    expect(defaultSettings().locale).toBe('es')
  })

  it('detectLocale matches on the base language of a regional tag', () => {
    Object.defineProperty(navigator, 'languages', { value: ['gl-ES'], configurable: true })
    expect(defaultSettings().locale).toBe('gl')
  })
})