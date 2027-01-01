import type { Locale } from '../models/types'
import { useSettings } from '../models/settings'
import { ca } from './ca'
import { es, type TranslationKey } from './es'
import { eu } from './eu'
import { gl } from './gl'

export const dictionaries: Record<Locale, Record<TranslationKey, string>> = { es, ca, gl, eu }

export type { TranslationKey }

export function resolveTemplate(template: string, params: Record<string, string | number> = {}): string {
  return template.replace(/\{(\w+)\}/g, (_, name: string) =>
    params[name] !== undefined ? String(params[name]) : `{${name}}`,
  )
}

export function tFor(locale: Locale, key: string, params?: Record<string, string | number>): string {
  const merged: Record<string, string> = { ...dictionaries.es, ...dictionaries[locale] }
  const template = merged[key]
  if (template === undefined) return key
  return params ? resolveTemplate(template, params) : template
}

// The locale lives in the shared settings store (models/settings.ts, F-01):
// i18n no longer keeps its own signal, so a locale change can never be
// reverted by another owner's write.
const { settings, updateSettings } = useSettings()
const activeLocale = () => settings().locale

/** Solid hook: reactive translator bound to the active locale. */
export function useT(): (key: string, params?: Record<string, string | number>) => string {
  return (key, params) => tFor(activeLocale(), key, params)
}

export function setLocale(locale: Locale): void {
  updateSettings({ locale })
}

export function applyDocumentLocale(): void {
  document.documentElement.lang = activeLocale()
}