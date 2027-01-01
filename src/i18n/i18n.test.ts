import { describe, expect, it } from 'vitest'
import { dictionaries, resolveTemplate, tFor, applyDocumentLocale, setLocale } from './index'
import { LOCALE_CODES } from '../models/locales'
import type { Locale } from '../models/types'

const ALL: Locale[] = [...LOCALE_CODES]

describe('dictionaries', () => {
  it('every locale has exactly the same keys as es', () => {
    const esKeys = Object.keys(dictionaries.es).sort()
    for (const locale of ALL) {
      const keys = Object.keys(dictionaries[locale]).sort()
      expect(keys, `locale ${locale} key drift`).toEqual(esKeys)
    }
  })

  it('no empty values in any dictionary', () => {
    for (const locale of ALL) {
      for (const [key, value] of Object.entries(dictionaries[locale])) {
        expect(value.trim(), `${locale}.${key} is empty`).not.toBe('')
      }
    }
  })
})

describe('resolveTemplate', () => {
  it('interpolates {name} placeholders', () => {
    expect(resolveTemplate('Hola {name}', { name: 'Marta' })).toBe('Hola Marta')
  })

  it('leaves templates without placeholders untouched', () => {
    expect(resolveTemplate('Sin placeholders')).toBe('Sin placeholders')
  })
})

describe('tFor', () => {
  it('resolves keys in the active locale', () => {
    expect(tFor('es', 'home.privacyNote')).toBe(dictionaries.es['home.privacyNote'])
    expect(tFor('ca', 'home.privacyNote')).toBe(dictionaries.ca['home.privacyNote'])
  })

  it('falls back to es for keys missing in the active locale', () => {
    const dict = dictionaries.ca as Record<string, string>
    const original = dict['home.privacyNote']
    delete dict['home.privacyNote']
    try {
      expect(tFor('ca', 'home.privacyNote')).toBe(dictionaries.es['home.privacyNote'])
    } finally {
      dict['home.privacyNote'] = original
    }
  })

  it('returns the key itself when missing everywhere', () => {
    expect(tFor('es', 'no.existe.clave')).toBe('no.existe.clave')
  })
})

describe('setLocale / applyDocumentLocale', () => {
  it('updates document.documentElement.lang', () => {
    setLocale('gl')
    applyDocumentLocale()
    expect(document.documentElement.lang).toBe('gl')
    setLocale('es')
    applyDocumentLocale()
    expect(document.documentElement.lang).toBe('es')
  })
})