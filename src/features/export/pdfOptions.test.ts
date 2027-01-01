import { beforeEach, describe, expect, it } from 'vitest'
import { safeRemoveItem, safeSetItem } from '../../lib/storage'
import {
  DEFAULT_PDF_OPTIONS,
  PDF_OPTIONS_KEY,
  loadPdfOptions,
  savePdfOptions,
} from './pdfOptions'

beforeEach(() => {
  safeRemoveItem(PDF_OPTIONS_KEY)
})

describe('loadPdfOptions', () => {
  it('returns the defaults when nothing is stored', () => {
    expect(loadPdfOptions()).toEqual(DEFAULT_PDF_OPTIONS)
  })

  it('round-trips saved options', () => {
    savePdfOptions({ pageSize: 'letter', orientation: 'landscape', marginMm: 5 })
    expect(loadPdfOptions()).toEqual({ pageSize: 'letter', orientation: 'landscape', marginMm: 5 })
  })

  it('falls back per-field on invalid values', () => {
    safeSetItem(
      PDF_OPTIONS_KEY,
      JSON.stringify({ pageSize: 'a3', orientation: 'sideways', marginMm: '10' }),
    )
    expect(loadPdfOptions()).toEqual(DEFAULT_PDF_OPTIONS)
  })

  it('clamps the margin to 0–50 mm', () => {
    savePdfOptions({ pageSize: 'a4', orientation: 'portrait', marginMm: 99 })
    expect(loadPdfOptions().marginMm).toBe(50)
    savePdfOptions({ pageSize: 'a4', orientation: 'portrait', marginMm: -3 })
    expect(loadPdfOptions().marginMm).toBe(0)
  })

  it('returns the defaults on corrupt JSON', () => {
    safeSetItem(PDF_OPTIONS_KEY, '{{{not json')
    expect(loadPdfOptions()).toEqual(DEFAULT_PDF_OPTIONS)
  })
})
