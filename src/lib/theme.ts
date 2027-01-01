import { useSettings } from '../models/settings'

/**
 * Theme resolution (spec §5): AppSettings.theme is the persisted record, but
 * its default ('light') must not shadow the system preference on first run.
 * "Has the user ever chosen?" is answered by the record's own
 * `themeExplicit` flag, written in the same updateSettings call as the
 * theme change — one persist + one signal notification, so reactive readers
 * never observe a half-applied choice (F-12). The first-run system choice
 * is applied but NOT persisted; only an explicit toggle writes.
 */
function systemPrefersDark(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  )
}

function effectiveDark(): boolean {
  const { settings } = useSettings()
  const s = settings()
  return s.themeExplicit ? s.theme === 'dark' : systemPrefersDark()
}

function apply(themeDark: boolean): void {
  document.documentElement.setAttribute('data-theme', themeDark ? 'dark' : 'light')
}

/** Non-reactive read (initTheme, tests). */
export function isDark(): boolean {
  return effectiveDark()
}

/** Reactive read for components (Topbar): re-evaluates on settings writes. */
export function isDarkReactive(): boolean {
  const { settings } = useSettings()
  // Always read the settings signal so reactive callers track it — even on
  // first run, where the choice comes from the system preference. Without
  // this read the ternary below short-circuits and the signal is never
  // subscribed, so the first explicit toggle would not re-render the toggle
  // button.
  const s = settings()
  return s.themeExplicit ? s.theme === 'dark' : systemPrefersDark()
}

export function initTheme(): void {
  apply(effectiveDark())
}

export function toggleTheme(): void {
  const { updateSettings } = useSettings()
  const next = effectiveDark() ? 'light' : 'dark'
  // Theme + explicit flag land in one atomic settings update: readers see
  // both together, never a theme change without its "chosen" flag (F-12).
  updateSettings({ theme: next, themeExplicit: true })
  apply(next === 'dark')
}
