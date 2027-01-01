import { safeGetItem, safeSetItem } from '../../lib/storage'

export type PdfPageSize = 'a4' | 'letter' | 'fit'

export interface PdfOptions {
  /** Named page size, or 'fit' for a page sized to each image plus margins. */
  pageSize: PdfPageSize
  orientation: 'portrait' | 'landscape'
  /** White margin around each image, in millimetres. */
  marginMm: number
}

export const DEFAULT_PDF_OPTIONS: PdfOptions = {
  pageSize: 'a4',
  orientation: 'portrait',
  marginMm: 10,
}

export const PDF_OPTIONS_KEY = 'dni-protect.pdfOptions'

export function loadPdfOptions(): PdfOptions {
  const raw = safeGetItem(PDF_OPTIONS_KEY)
  if (!raw) return { ...DEFAULT_PDF_OPTIONS }
  try {
    const parsed = JSON.parse(raw) as Partial<PdfOptions>
    const pageSize: PdfPageSize =
      parsed.pageSize === 'a4' || parsed.pageSize === 'letter' || parsed.pageSize === 'fit'
        ? parsed.pageSize
        : DEFAULT_PDF_OPTIONS.pageSize
    const orientation =
      parsed.orientation === 'portrait' || parsed.orientation === 'landscape'
        ? parsed.orientation
        : DEFAULT_PDF_OPTIONS.orientation
    const marginMm =
      typeof parsed.marginMm === 'number' && Number.isFinite(parsed.marginMm)
        ? Math.min(50, Math.max(0, parsed.marginMm))
        : DEFAULT_PDF_OPTIONS.marginMm
    return { pageSize, orientation, marginMm }
  } catch {
    return { ...DEFAULT_PDF_OPTIONS }
  }
}

export function savePdfOptions(options: PdfOptions): void {
  safeSetItem(PDF_OPTIONS_KEY, JSON.stringify(options))
}
