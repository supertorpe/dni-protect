import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { SETTINGS_KEY } from '../models/settings'

// jsdom has no matchMedia; stub it per test with a mutable prefers-dark flag.
function mockMatchMedia(prefersDark: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-color-scheme: dark)' ? prefersDark : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  })
}

describe('theme', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
    vi.resetModules()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('first run with system dark: applies dark WITHOUT persisting', async () => {
    mockMatchMedia(true)
    const { initTheme, isDark } = await import('./theme')
    initTheme()
    expect(isDark()).toBe(true)
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(localStorage.getItem(SETTINGS_KEY)).toBeNull()
  })

  it('first run with system light: applies light', async () => {
    mockMatchMedia(false)
    const { initTheme, isDark } = await import('./theme')
    initTheme()
    expect(isDark()).toBe(false)
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
  })

  it('stored explicit choice wins over system preference', async () => {
    mockMatchMedia(true)
    // A genuine explicit choice is recorded in the record itself (F-12):
    // themeExplicit means "the user chose".
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        locale: 'es',
        theme: 'light',
        themeExplicit: true,
        highAccuracy: false,
        bwDefault: true,
        watermarkDefault: true,
      }),
    )
    const { initTheme, isDark } = await import('./theme')
    initTheme()
    expect(isDark()).toBe(false)
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
  })

  it('an unrelated settings write does not discard the system preference (review I1)', async () => {
    mockMatchMedia(true)
    // Simulate what updateSettings({ locale }) persists: the whole record,
    // including the DEFAULT theme:'light', with no explicit theme choice.
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        locale: 'en',
        theme: 'light',
        themeExplicit: false,
        highAccuracy: false,
        bwDefault: true,
        watermarkDefault: true,
      }),
    )
    const { initTheme, isDark } = await import('./theme')
    initTheme()
    // SETTINGS_KEY now exists but themeExplicit is false: the system
    // preference must still win. The old SETTINGS_KEY-presence probe would
    // have wrongly returned light here, stranding the DOM in dark.
    expect(isDark()).toBe(true)
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
  })

  it('first toggle after an unrelated write is not a no-op (review I1)', async () => {
    mockMatchMedia(true)
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        locale: 'en',
        theme: 'light',
        themeExplicit: false,
        highAccuracy: false,
        bwDefault: true,
        watermarkDefault: true,
      }),
    )
    const { initTheme, toggleTheme, isDark } = await import('./theme')
    initTheme()
    expect(isDark()).toBe(true) // system dark applied, nothing persisted
    // The old bug: the first toggle re-applied dark (record present, default
    // theme 'light' → flip to 'dark') — a visible no-op while the page
    // stayed dark.
    toggleTheme()
    expect(isDark()).toBe(false) // now genuinely light
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY!) ?? '{}').themeExplicit).toBe(true)
  })

  it('toggleTheme records the explicit choice inside the settings record', async () => {
    // F-12: "has the user chosen?" must live in the settings record itself,
    // not in a separately-ordered marker write.
    mockMatchMedia(false)
    const { initTheme, toggleTheme } = await import('./theme')
    initTheme()
    toggleTheme()
    const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY!) ?? '{}')
    expect(stored.theme).toBe('dark')
    expect(stored.themeExplicit).toBe(true)
  })

  it('toggleTheme persists the explicit choice and flips data-theme', async () => {
    mockMatchMedia(false)
    const { initTheme, toggleTheme, isDark } = await import('./theme')
    initTheme()
    toggleTheme()
    expect(isDark()).toBe(true)
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY!) ?? '{}')
    expect(stored.theme).toBe('dark')
    // The record's own themeExplicit flag is what later reads probe (F-12).
    expect(stored.themeExplicit).toBe(true)
    toggleTheme()
    expect(isDark()).toBe(false)
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY!) ?? '{}').theme).toBe('light')
  })
})