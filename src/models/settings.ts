import { createSignal } from 'solid-js'
import type { AppSettings, Locale } from './types'
import { LOCALE_CODES } from './locales'
import { safeGetItem, safeSetItem } from '../lib/storage'

export const SETTINGS_KEY = 'dni-protect.settings'

/** Current persisted-format version. Records written before versioning
 *  (bare settings JSON, no `version`) are legacy v0 and migrate on load. */
export const SETTINGS_VERSION = 1

/** Pre-F-12 explicit-theme marker key, read once on load for migration. */
export const LEGACY_THEME_CHOSEN_KEY = 'dni-protect.theme-chosen'

const THEMES = ['light', 'dark'] as const

export function detectLocale(): Locale {
  const languages = typeof navigator !== 'undefined' ? navigator.languages ?? [] : []
  for (const lang of languages) {
    const base = lang.split('-')[0].toLowerCase() as Locale
    if (LOCALE_CODES.includes(base)) return base
  }
  return 'es'
}

export function defaultSettings(): AppSettings {
  return {
    locale: detectLocale(),
    theme: 'light',
    themeExplicit: false,
    highAccuracy: false,
    bwDefault: true,
    watermarkDefault: true,
  }
}

export function loadSettings(): AppSettings {
  const defaults = defaultSettings()
  const raw = safeGetItem(SETTINGS_KEY)
  if (!raw) return defaults
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return defaults
  }
  if (typeof parsed !== 'object' || parsed === null) return defaults
  const obj = parsed as Record<string, unknown>
  // `version` is persistence metadata, not a setting: strip it so callers
  // always see a plain AppSettings. A missing version is a legacy (v0)
  // bare record; a newer version is read forward-compatibly by coercing
  // the known fields and defaulting anything unrecognized. The next
  // saveSettings() rewrites the record at the current version.
  const { version: _version, ...fields } = obj
  return {
    locale: LOCALE_CODES.includes(fields.locale as Locale) ? (fields.locale as Locale) : defaults.locale,
    theme: THEMES.includes(fields.theme as (typeof THEMES)[number]) ? (fields.theme as AppSettings['theme']) : defaults.theme,
    // Legacy records (pre-F-12) carried an explicit-choice marker under a
    // separate storage key; honour it once, then the record is self-sufficient.
    themeExplicit:
      typeof fields.themeExplicit === 'boolean'
        ? fields.themeExplicit
        : safeGetItem(LEGACY_THEME_CHOSEN_KEY) !== null,
    highAccuracy: typeof fields.highAccuracy === 'boolean' ? fields.highAccuracy : defaults.highAccuracy,
    bwDefault: typeof fields.bwDefault === 'boolean' ? fields.bwDefault : defaults.bwDefault,
    watermarkDefault: typeof fields.watermarkDefault === 'boolean' ? fields.watermarkDefault : defaults.watermarkDefault,
  }
}

export function saveSettings(settings: AppSettings): void {
  safeSetItem(SETTINGS_KEY, JSON.stringify({ version: SETTINGS_VERSION, ...settings }))
}

// Single reactive owner of the settings record (F-01). Every writer goes
// through updateSettings, so storage and every reactive reader stay in
// sync; editor-state and i18n read from this one signal instead of
// keeping their own snapshots.
const [settings, setSettings] = createSignal<AppSettings>(loadSettings())

/** Reactive settings record plus a patch updater that persists on write. */
export function useSettings(): {
  settings: () => AppSettings
  updateSettings: (patch: Partial<AppSettings>) => AppSettings
} {
  const updateSettings = (patch: Partial<AppSettings>): AppSettings => {
    const next = { ...settings(), ...patch }
    // Persist BEFORE notifying: reactive readers (e.g. the theme toggle's
    // isDarkReactive) re-run synchronously inside setSettings, and they
    // consult storage (safeGetItem) to decide "has the user chosen?". If the
    // signal fired first, those readers would see empty storage and fall
    // back to the system preference, silently dropping the first toggle.
    saveSettings(next)
    setSettings(next)
    return next
  }
  return { settings, updateSettings }
}