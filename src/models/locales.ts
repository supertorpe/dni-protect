/**
 * Supported UI locales in display order — the single source of truth. The
 * Locale type, settings detection, the Home switcher, and the i18n tests all
 * derive from this list; adding a locale means adding a dictionary plus one
 * entry here.
 */
export const LOCALE_CODES = ['es', 'ca', 'gl', 'eu'] as const

export type Locale = (typeof LOCALE_CODES)[number]