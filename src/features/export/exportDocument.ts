import { PDFDocument, PageSizes, rgb } from 'pdf-lib'
import type { Side, RedactionBar, WatermarkState } from '../../models/types'
import { REDACTION_COLOR } from '../../models/constants'
import { drawWatermark } from '../../lib/watermark'
import { useEditorState } from '../../models/editor-state'
import { DEFAULT_PDF_OPTIONS, type PdfOptions } from './pdfOptions'

/** Everything the final-export painter needs — explicit inputs only. */
export interface RedactedRenderInput {
  /** Corrected image canvas drawn underneath the redactions. */
  image: HTMLCanvasElement
  width: number
  height: number
  bars: RedactionBar[]
  watermark: WatermarkState
  bw: boolean
}

/**
 * Pure painting core: image (+ optional grayscale) → opaque bars → watermark.
 * Reads only its arguments — no store, no DOM lookups — so the pixel mapping
 * can be driven and verified with arbitrary inputs.
 */
export function paintRedacted(
  ctx: CanvasRenderingContext2D,
  input: RedactedRenderInput,
): void {
  const { image, width, height, bars, watermark, bw } = input

  // Draw image with grayscale filter if enabled.
  if (bw) {
    ctx.filter = 'grayscale(1)'
  }
  ctx.drawImage(image, 0, 0)
  ctx.filter = 'none'

  // Draw opaque red bars.
  ctx.fillStyle = REDACTION_COLOR
  for (const bar of bars) {
    const x = bar.x * width
    const y = bar.y * height
    const w = bar.w * width
    const h = bar.h * height
    ctx.fillRect(x, y, w, h)
  }

  // Draw watermark if non-empty (drawWatermark skips blank text itself).
  drawWatermark(ctx, width, height, watermark)
}

/**
 * Render the final export canvas from explicit inputs: image + opaque
 * bars + watermark. Reads only its argument — the caller (an app-level
 * export action) resolves the side's state, so thumbnails and exports
 * never depend on the global store from inside the painter.
 * Returns a fresh canvas — the editing canvas is never mutated (spec §7).
 */
export function renderFinal(input: RedactedRenderInput): HTMLCanvasElement {
  // Clone the corrected canvas.
  const canvas = document.createElement('canvas')
  canvas.width = input.width
  canvas.height = input.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D context not supported')

  paintRedacted(ctx, input)

  return canvas
}

/**
 * Export a side as a PNG blob. Resolves the side's state at this
 * app-level boundary and hands the pure painter explicit inputs.
 */
export async function exportPng(side: Side): Promise<Blob> {
  const state = useEditorState()
  const crop = state.corrected()[side]
  if (!crop) {
    throw new Error(`No corrected image for side ${side}`)
  }
  const canvas = renderFinal({
    image: crop.canvas,
    width: crop.width,
    height: crop.height,
    bars: state.bars()[side],
    watermark: state.watermark()[side],
    bw: state.bw()[side],
  })
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob)
        else reject(new Error('Failed to create PNG blob'))
      },
      'image/png',
    )
  })
}

function pageSizePoints(size: Exclude<PdfOptions['pageSize'], 'fit'>, orientation: PdfOptions['orientation']): [number, number] {
  const base = size === 'letter' ? PageSizes.Letter : PageSizes.A4
  const [w, h] = base
  return orientation === 'landscape' ? [h, w] : [w, h]
}

/**
 * Export front and back as a combined PDF. Each image is drawn centred
 * on a page of the chosen size, scaled to fit inside the margin; with
 * 'fit' the page is sized to the image plus the margin on every side.
 */
export async function exportPdf(
  front: Blob,
  back: Blob,
  options: PdfOptions = DEFAULT_PDF_OPTIONS,
): Promise<Blob> {
  const pdfDoc = await PDFDocument.create()
  const margin = Math.max(0, options.marginMm) * 72 / 25.4

  // Embed the PNGs.
  const frontImage = await pdfDoc.embedPng(await front.arrayBuffer())
  const backImage = await pdfDoc.embedPng(await back.arrayBuffer())

  for (const image of [frontImage, backImage]) {
    const [pageW, pageH] =
      options.pageSize === 'fit'
        ? [image.width + margin * 2, image.height + margin * 2]
        : pageSizePoints(options.pageSize, options.orientation)
    const page = pdfDoc.addPage([pageW, pageH])
    const scale = Math.min(
      Math.max(1, pageW - margin * 2) / image.width,
      Math.max(1, pageH - margin * 2) / image.height,
    )
    const drawW = image.width * scale
    const drawH = image.height * scale
    page.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: rgb(1, 1, 1) })
    page.drawImage(image, {
      x: (pageW - drawW) / 2,
      y: (pageH - drawH) / 2,
      width: drawW,
      height: drawH,
    })
  }

  const pdfBytes = await pdfDoc.save()
  return new Blob([pdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' })
}

/** Result of a share/download attempt. `'cancelled'` = user dismissed the share sheet. */
export type ShareResult = 'shared' | 'downloaded' | 'cancelled'

/** Trigger browser downloads for the given blobs. */
export function downloadBlobs(blobs: Array<{ name: string; blob: Blob }>): void {
  for (const { name, blob } of blobs) {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = name
    a.click()
    // Defer revocation to the next macrotask: revoking synchronously right
    // after click() can cancel the download in some browsers (Firefox has
    // historically not tolerated it). The click's default action starts
    // while the URL is still live.
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }
}

/**
 * Share blobs via Web Share API when available, else fall back to download.
 *
 * A user cancellation of the share sheet (AbortError) is a no-op, NOT a
 * failure: falling through to downloads would surprise the user with files
 * they just declined. Only a real share failure falls through.
 */
export async function shareOrDownload(
  blobs: Array<{ name: string; blob: Blob }>,
  opts: { title?: string } = {},
): Promise<ShareResult> {
  const files = blobs.map(({ name, blob }) => new File([blob], name, { type: blob.type }))

  if (navigator.canShare?.({ files })) {
    try {
      await navigator.share({ files, title: opts.title })
      return 'shared'
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return 'cancelled'
      // Real share failure — log it (every other catch in the codebase logs)
      // so a share-API breakage is distinguishable from a user cancel, then
      // fall through to download.
      console.error('Share failed:', err)
    }
  }

  downloadBlobs(blobs)
  return 'downloaded'
}