import { PDFDocument } from 'pdf-lib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { shareOrDownload, exportPdf } from './exportDocument'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('shareOrDownload', () => {
  it('calls navigator.share when canShare returns true', async () => {
    const shareMock = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', {
      canShare: vi.fn().mockReturnValue(true),
      share: shareMock,
    })

    const blob = new Blob(['test'], { type: 'image/png' })
    const result = await shareOrDownload([{ name: 'test.png', blob }])

    expect(result).toBe('shared')
    expect(shareMock).toHaveBeenCalled()
  })

  it('returns "cancelled" (not a download) when the user dismisses the share sheet', async () => {
    const abort = new Error('The user aborted a request.')
    abort.name = 'AbortError'
    const shareMock = vi.fn().mockRejectedValue(abort)
    vi.stubGlobal('navigator', {
      canShare: vi.fn().mockReturnValue(true),
      share: shareMock,
    })

    // A download must NOT happen after a cancel — the user just declined.
    const anchorSpy = vi.spyOn(document, 'createElement')
    const blob = new Blob(['test'], { type: 'image/png' })
    const result = await shareOrDownload([{ name: 'test.png', blob }])

    expect(result).toBe('cancelled')
    expect(shareMock).toHaveBeenCalled()
    expect(anchorSpy).not.toHaveBeenCalled()
  })

  it('falls through to download on a real share failure', async () => {
    vi.stubGlobal('navigator', {
      canShare: vi.fn().mockReturnValue(true),
      share: vi.fn().mockRejectedValue(new Error('boom')),
    })
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn().mockReturnValue('blob:test'),
      revokeObjectURL: vi.fn(),
    })

    const blob = new Blob(['test'], { type: 'image/png' })
    const result = await shareOrDownload([{ name: 'test.png', blob }])

    expect(result).toBe('downloaded')
  })

  it('triggers download anchors when canShare returns false', async () => {
    const anchors: Array<{ download: string; href: string }> = []
    const originalCreateElement = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'a') {
        const a = originalCreateElement(tag) as HTMLAnchorElement
        Object.defineProperty(a, 'download', {
          set: (v: string) => anchors.push({ download: v, href: a.href }),
          get: () => anchors[anchors.length - 1]?.download ?? '',
        })
        return a
      }
      return originalCreateElement(tag)
    })

    vi.stubGlobal('navigator', {
      canShare: vi.fn().mockReturnValue(false),
    })
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn().mockReturnValue('blob:test'),
      revokeObjectURL: vi.fn(),
    })

    const blob = new Blob(['test'], { type: 'image/png' })
    const result = await shareOrDownload([{ name: 'test.png', blob }])

    expect(result).toBe('downloaded')
  })

  it('creates one download anchor per blob with the blob name and object URL', async () => {
    // F-31 invariant: every blob gets its own anchor, named and pointed at
    // the object URL — independent of when the URL is revoked.
    const created: Array<{ download: string; href: string }> = []
    const originalCreateElement = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'a') {
        const a = originalCreateElement(tag) as HTMLAnchorElement
        Object.defineProperty(a, 'download', {
          set: (v: string) => created.push({ download: v, href: a.href }),
          get: () => created[created.length - 1]?.download ?? '',
        })
        return a
      }
      return originalCreateElement(tag)
    })

    vi.stubGlobal('navigator', {
      canShare: vi.fn().mockReturnValue(false),
    })
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn().mockReturnValue('blob:test'),
      revokeObjectURL: vi.fn(),
    })

    const result = await shareOrDownload([
      { name: 'front.png', blob: new Blob(['a'], { type: 'image/png' }) },
      { name: 'back.png', blob: new Blob(['b'], { type: 'image/png' }) },
    ])

    expect(result).toBe('downloaded')
    expect(created.map((c) => c.download)).toEqual(['front.png', 'back.png'])
    for (const anchor of created) {
      expect(anchor.href).toBe('blob:test')
    }
  })

  it('logs a real share failure instead of swallowing it', async () => {
    // F-31: a genuine navigator.share rejection must be logged (codebase
    // convention) so a share-API breakage is distinguishable from a cancel.
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('navigator', {
      canShare: vi.fn().mockReturnValue(true),
      share: vi.fn().mockRejectedValue(new Error('boom')),
    })
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn().mockReturnValue('blob:test'),
      revokeObjectURL: vi.fn(),
    })

    const result = await shareOrDownload([
      { name: 'test.png', blob: new Blob(['test'], { type: 'image/png' }) },
    ])

    expect(result).toBe('downloaded')
    expect(errSpy).toHaveBeenCalled()
  })

  it('stays silent on a user cancel', async () => {
    // A cancel is a no-op, not a failure: it must not be logged as an error.
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const abort = new Error('The user aborted a request.')
    abort.name = 'AbortError'
    vi.stubGlobal('navigator', {
      canShare: vi.fn().mockReturnValue(true),
      share: vi.fn().mockRejectedValue(abort),
    })

    const result = await shareOrDownload([
      { name: 'test.png', blob: new Blob(['test'], { type: 'image/png' }) },
    ])

    expect(result).toBe('cancelled')
    expect(errSpy).not.toHaveBeenCalled()
  })

  it('defers object URL revocation past the click', async () => {
    // F-31: revoking synchronously after click() can cancel the download in
    // some browsers, so revocation is deferred to a later macrotask.
    vi.stubGlobal('navigator', {
      canShare: vi.fn().mockReturnValue(false),
    })
    const revokeSpy = vi.fn()
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn().mockReturnValue('blob:test'),
      revokeObjectURL: revokeSpy,
    })

    await shareOrDownload([{ name: 'test.png', blob: new Blob(['test'], { type: 'image/png' }) }])

    // The click has been dispatched but revocation is deferred, so it has
    // not run yet (microtask continuations precede the pending macrotask).
    expect(revokeSpy).not.toHaveBeenCalled()

    // Let the macrotask queue drain.
    await new Promise((r) => setTimeout(r, 0))
    expect(revokeSpy).toHaveBeenCalledWith('blob:test')
  })
})

describe('exportPdf', () => {
  it('produces a PDF blob with %PDF header', async () => {
    // Create two 1×1 PNG blobs (minimal valid PNG).
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, // PNG signature
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, // IHDR chunk
      0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, // 1×1
      0x08, 0x02, 0x00, 0x00, 0x00, // bit depth 8, color type 2 (RGB)
      0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00, 0x0c, // IDAT chunk (compressed)
      0x49, 0x44, 0x41, 0x54, 0x08, 0xd9, 0xc3, 0xc0,
      0x18, 0x66, 0x60, 0x00, 0x00, 0x00, 0x04, 0x00,
      0x01, // CRC
      0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, // IEND chunk
      0xae, 0x42, 0x60, 0x82,
    ])
    const frontBlob = new Blob([pngBytes], { type: 'image/png' })
    const backBlob = new Blob([pngBytes], { type: 'image/png' })

    const pdfBlob = await exportPdf(frontBlob, backBlob)

    expect(pdfBlob).toBeInstanceOf(Blob)
    expect(pdfBlob.type).toBe('application/pdf')

    const buffer = await pdfBlob.arrayBuffer()
    const header = new Uint8Array(buffer.slice(0, 4))
    expect(String.fromCharCode(...header)).toBe('%PDF')
  })

  // Minimal valid 1×1 PNG, shared by the page-size assertions below.
  const onePixelPng = new Blob(
    [
      new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
        0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90,
        0x77, 0x53, 0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd9, 0xc3, 0xc0,
        0x18, 0x66, 0x60, 0x00, 0x00, 0x00, 0x04, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45,
        0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
      ]),
    ],
    { type: 'image/png' },
  )

  async function pageSizes(pdfBlob: Blob): Promise<Array<[number, number]>> {
    const doc = await PDFDocument.load(await pdfBlob.arrayBuffer())
    return doc.getPages().map((page) => {
      const { width, height } = page.getSize()
      return [width, height] as [number, number]
    })
  }

  it('defaults to A4 portrait pages', async () => {
    const sizes = await pageSizes(await exportPdf(onePixelPng, onePixelPng))
    expect(sizes).toHaveLength(2)
    for (const [w, h] of sizes) {
      expect(w).toBeCloseTo(595.28, 2)
      expect(h).toBeCloseTo(841.89, 2)
    }
  })

  it('swaps width and height for landscape', async () => {
    const sizes = await pageSizes(
      await exportPdf(onePixelPng, onePixelPng, { pageSize: 'a4', orientation: 'landscape', marginMm: 10 }),
    )
    expect(sizes[0][0]).toBeCloseTo(841.89, 2)
    expect(sizes[0][1]).toBeCloseTo(595.28, 2)
  })

  it('uses Letter dimensions', async () => {
    const sizes = await pageSizes(
      await exportPdf(onePixelPng, onePixelPng, { pageSize: 'letter', orientation: 'portrait', marginMm: 10 }),
    )
    expect(sizes[0][0]).toBeCloseTo(612, 2)
    expect(sizes[0][1]).toBeCloseTo(792, 2)
  })

  it('sizes the page to the image plus the margin for fit', async () => {
    const sizes = await pageSizes(
      await exportPdf(onePixelPng, onePixelPng, { pageSize: 'fit', orientation: 'portrait', marginMm: 10 }),
    )
    const expected = 1 + 2 * (10 * 72 / 25.4)
    expect(sizes[0][0]).toBeCloseTo(expected, 5)
    expect(sizes[0][1]).toBeCloseTo(expected, 5)
  })
})