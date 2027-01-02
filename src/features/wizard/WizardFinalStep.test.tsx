import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, screen } from '@solidjs/testing-library'
import { WizardFinalStep } from './WizardFinalStep'
import { seedEditorState } from '../../models/editor-state'
import { DEFAULT_WATERMARK } from '../../models/constants'
import { safeRemoveItem } from '../../lib/storage'
import { PDF_OPTIONS_KEY } from '../export/pdfOptions'

// The export module is mocked wholesale: the step's job is button wiring and
// enable/disable rules, not pixel painting (painting is covered by
// exportDocument's paintRedacted suite). renderFinal is stubbed to return a
// blank canvas — jsdom cannot paint, and thumbnails are call behavior here.
const exportApi = vi.hoisted(() => ({
  exportPng: vi.fn(),
  exportPdf: vi.fn(),
  shareOrDownload: vi.fn(),
  downloadBlobs: vi.fn(),
  renderFinal: vi.fn(),
}))

vi.mock('../../features/export/exportDocument', () => ({
  exportPng: exportApi.exportPng,
  exportPdf: exportApi.exportPdf,
  shareOrDownload: exportApi.shareOrDownload,
  downloadBlobs: exportApi.downloadBlobs,
  renderFinal: exportApi.renderFinal,
}))

import type { CropResult } from '../../models/types'

function makeCanvas(width = 940, height = 576): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

function makeCrop(width = 940, height = 576): CropResult {
  return {
    canvas: makeCanvas(width, height),
    quad: [
      { x: 0, y: 0 },
      { x: width, y: 0 },
      { x: width, y: height },
      { x: 0, y: height },
    ],
    width,
    height,
  }
}

function seedBothSides() {
  seedEditorState({ corrected: { front: makeCrop(940, 576), back: makeCrop(640, 400) } })
  seedEditorState({ bars: { front: [], back: [] } })
  seedEditorState({ watermark: { front: { ...DEFAULT_WATERMARK }, back: { ...DEFAULT_WATERMARK } } })
  seedEditorState({ bw: { front: false, back: false } })
}

function normalizeState() {
  seedEditorState({ corrected: { front: null, back: null } })
  seedEditorState({ bars: { front: [], back: [] } })
  seedEditorState({ watermark: { front: { ...DEFAULT_WATERMARK }, back: { ...DEFAULT_WATERMARK } } })
  seedEditorState({ error: null })
}

function buttonByText(label: string): HTMLButtonElement {
  const btn = screen
    .queryAllByText(label)
    .map((el) => el.closest('button'))
    .find((b): b is HTMLButtonElement => !!b)
  if (!btn) throw new Error(`no button containing "${label}"`)
  return btn
}

/** The two 40×40 toolbar buttons are identified by their aria-labels. */
const EXPORT_BTN = 'Exportar'
const SHARE_BTN = 'Compartir'

function openMenu(name: string): void {
  fireEvent.click(screen.getByRole('button', { name }))
}

beforeEach(() => {
  normalizeState()
  safeRemoveItem(PDF_OPTIONS_KEY)
  // jsdom has no 2D context; the thumbnail effect needs a truthy ctx with
  // drawImage. Recording is not the point here — wiring is.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D)
  exportApi.exportPng.mockReset()
  exportApi.exportPdf.mockReset()
  exportApi.shareOrDownload.mockReset()
  exportApi.downloadBlobs.mockReset()
  exportApi.renderFinal.mockReset()
  exportApi.exportPng.mockResolvedValue(new Blob([new Uint8Array([1])], { type: 'image/png' }))
  exportApi.exportPdf.mockResolvedValue(new Blob([new Uint8Array([1])], { type: 'application/pdf' }))
  exportApi.shareOrDownload.mockResolvedValue('shared')
  exportApi.renderFinal.mockImplementation((side: 'front' | 'back') =>
    makeCanvas(side === 'front' ? 940 : 640, side === 'front' ? 576 : 400),
  )
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('WizardFinalStep', () => {
  it('renders one card per finished side with a thumbnail canvas', () => {
    seedBothSides()
    render(() => (
      <WizardFinalStep onEditSide={() => {}} onAddBack={() => {}} onFinish={() => {}} />
    ))

    expect(screen.getByText('Anverso')).toBeTruthy()
    expect(screen.getByText('Reverso')).toBeTruthy()
    // Thumbnails render through the export pipeline (renderFinal per side).
    expect(exportApi.renderFinal).toHaveBeenCalledTimes(2)
    expect(document.querySelectorAll('canvas').length).toBeGreaterThanOrEqual(2)
  })

  it('clicking a card jumps back into that side', () => {
    seedBothSides()
    const onEditSide = vi.fn()
    const { container } = render(() => (
      <WizardFinalStep onEditSide={onEditSide} onAddBack={() => {}} onFinish={() => {}} />
    ))

    const frontCard = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Anverso') && !b.textContent?.includes('Reverso'),
    ) as HTMLButtonElement
    fireEvent.click(frontCard)
    expect(onEditSide).toHaveBeenCalledWith('front')
  })

  it('front-only state shows the add-back card and calls onAddBack', () => {
    seedEditorState({ corrected: { front: makeCrop(), back: null } })
    const onAddBack = vi.fn()
    render(() => (
      <WizardFinalStep onEditSide={() => {}} onAddBack={onAddBack} onFinish={() => {}} />
    ))

    const addBack = buttonByText('Añadir reverso')
    expect(addBack).toBeTruthy()
    fireEvent.click(addBack)
    expect(onAddBack).toHaveBeenCalledTimes(1)
    // No back card exists.
    expect(screen.queryByText('Reverso')).toBeNull()
  })

  it('PDF menu item is disabled without both sides', () => {
    seedEditorState({ corrected: { front: makeCrop(), back: null } })
    render(() => (
      <WizardFinalStep onEditSide={() => {}} onAddBack={() => {}} onFinish={() => {}} />
    ))

    openMenu(EXPORT_BTN)
    expect((screen.getByRole('menuitem', { name: 'PDF combinado' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('combined PDF menu item shares the combined document', async () => {
    seedBothSides()
    render(() => (
      <WizardFinalStep onEditSide={() => {}} onAddBack={() => {}} onFinish={() => {}} />
    ))

    openMenu(EXPORT_BTN)
    const pdfItem = screen.getByRole('menuitem', { name: 'PDF combinado' })
    expect((pdfItem as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(pdfItem)
    // Second popup first: the export runs only on confirm.
    expect(screen.getByRole('dialog', { name: 'Opciones de exportación' })).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'PDF combinado' }))
    await vi.waitFor(() => {
      expect(exportApi.exportPdf).toHaveBeenCalledTimes(1)
    })
  })

  it('PDF menu item opens the size dialog instead of exporting immediately', () => {
    seedBothSides()
    render(() => (
      <WizardFinalStep onEditSide={() => {}} onAddBack={() => {}} onFinish={() => {}} />
    ))

    openMenu(EXPORT_BTN)
    fireEvent.click(screen.getByRole('menuitem', { name: 'PDF combinado' }))

    expect(screen.getByRole('dialog', { name: 'Opciones de exportación' })).not.toBeNull()
    expect(exportApi.exportPdf).not.toHaveBeenCalled()
    expect(exportApi.exportPng).not.toHaveBeenCalled()
  })

  it('confirming the PDF dialog exports with the chosen size and persists it', async () => {
    seedBothSides()
    render(() => (
      <WizardFinalStep onEditSide={() => {}} onAddBack={() => {}} onFinish={() => {}} />
    ))

    openMenu(EXPORT_BTN)
    fireEvent.click(screen.getByRole('menuitem', { name: 'PDF combinado' }))
    fireEvent.change(screen.getByLabelText('Tamaño de página'), { target: { value: 'letter' } })
    fireEvent.click(screen.getByRole('button', { name: 'PDF combinado' }))

    await vi.waitFor(() => {
      expect(exportApi.exportPdf).toHaveBeenCalledTimes(1)
    })
    expect(exportApi.exportPdf.mock.calls[0][2]).toEqual({
      pageSize: 'letter',
      orientation: 'portrait',
      marginMm: 10,
    })
    expect(JSON.parse(localStorage.getItem(PDF_OPTIONS_KEY)!).pageSize).toBe('letter')
  })

  it('canceling the PDF dialog closes it without exporting', () => {
    seedBothSides()
    render(() => (
      <WizardFinalStep onEditSide={() => {}} onAddBack={() => {}} onFinish={() => {}} />
    ))

    openMenu(EXPORT_BTN)
    fireEvent.click(screen.getByRole('menuitem', { name: 'PDF combinado' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(exportApi.exportPdf).not.toHaveBeenCalled()
  })

  it('share PDF opens the size dialog and confirm shares the PDF', async () => {
    seedBothSides()
    render(() => (
      <WizardFinalStep onEditSide={() => {}} onAddBack={() => {}} onFinish={() => {}} />
    ))

    fireEvent.click(screen.getByRole('button', { name: SHARE_BTN }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Compartir PDF' }))
    expect(screen.getByRole('dialog', { name: 'Opciones de exportación' })).not.toBeNull()
    fireEvent.change(screen.getByLabelText('Orientación'), { target: { value: 'landscape' } })
    fireEvent.click(screen.getByRole('button', { name: 'Compartir PDF' }))

    await vi.waitFor(() => {
      expect(exportApi.exportPdf).toHaveBeenCalledTimes(1)
    })
    expect(exportApi.exportPdf.mock.calls[0][2]).toMatchObject({ orientation: 'landscape' })
    expect(exportApi.shareOrDownload.mock.calls.at(-1)?.[0]).toHaveLength(1)
    expect(exportApi.shareOrDownload.mock.calls.at(-1)?.[0][0].name).toBe('dni-copia.pdf')
  })

  it('renders both PNGs concurrently for a combined PDF (F-27)', async () => {
    const resolvers = new Map<string, (blob: Blob) => void>()
    exportApi.exportPng.mockImplementation(
      (side: 'front' | 'back') =>
        new Promise<Blob>((resolve) => {
          resolvers.set(side, resolve)
        }),
    )
    seedBothSides()
    render(() => (
      <WizardFinalStep onEditSide={() => {}} onAddBack={() => {}} onFinish={() => {}} />
    ))

    openMenu(EXPORT_BTN)
    fireEvent.click(screen.getByRole('menuitem', { name: 'PDF combinado' }))
    fireEvent.click(screen.getByRole('button', { name: 'PDF combinado' }))

    // Both renders must start before either resolves: sequential rendering
    // serializes two independent canvas paints.
    await vi.waitFor(() => {
      expect(exportApi.exportPng).toHaveBeenCalledWith('front')
      expect(exportApi.exportPng).toHaveBeenCalledWith('back')
    })
    resolvers.get('front')!(new Blob([new Uint8Array([1])], { type: 'image/png' }))
    resolvers.get('back')!(new Blob([new Uint8Array([2])], { type: 'image/png' }))
    await vi.waitFor(() => {
      expect(exportApi.exportPdf).toHaveBeenCalledTimes(1)
    })
  })

  it('PDF failure logs the original error and falls back to PNG download', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    exportApi.exportPdf.mockRejectedValue(new Error('pdf exploded'))
    seedBothSides()
    render(() => (
      <WizardFinalStep onEditSide={() => {}} onAddBack={() => {}} onFinish={() => {}} />
    ))

    openMenu(EXPORT_BTN)
    fireEvent.click(screen.getByRole('menuitem', { name: 'PDF combinado' }))
    fireEvent.click(screen.getByRole('button', { name: 'PDF combinado' }))

    await vi.waitFor(() => {
      expect(exportApi.downloadBlobs).toHaveBeenCalled()
    })
    // Fallback downloads the two PNGs, not the PDF.
    expect(exportApi.downloadBlobs.mock.calls.at(-1)?.[0]).toHaveLength(2)
    expect(
      errorSpy.mock.calls.some((call) =>
        call.some((arg) => String((arg as Error)?.message ?? arg).includes('pdf exploded')),
      ),
    ).toBe(true)
  })

  it('share is available for a single side and shares that side only', async () => {
    seedEditorState({ corrected: { front: makeCrop(), back: null } })
    render(() => (
      <WizardFinalStep onEditSide={() => {}} onAddBack={() => {}} onFinish={() => {}} />
    ))

    const share = screen.getByRole('button', { name: SHARE_BTN })
    expect((share as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(share)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Compartir imágenes' }))
    await vi.waitFor(() => {
      expect(exportApi.shareOrDownload).toHaveBeenCalledTimes(1)
    })
    // First argument is the blob list — one entry for the front side only.
    const blobs = exportApi.shareOrDownload.mock.calls[0][0]
    expect(blobs).toHaveLength(1)
    expect(blobs[0].name).toContain('anverso')
  })

  it('PNG download per side uses the export pipeline', async () => {
    seedBothSides()
    render(() => (
      <WizardFinalStep onEditSide={() => {}} onAddBack={() => {}} onFinish={() => {}} />
    ))

    openMenu(EXPORT_BTN)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Descargar PNG (anverso)' }))
    await vi.waitFor(() => {
      expect(exportApi.exportPng).toHaveBeenCalledWith('front')
    })
  })

  it('export failure shows the error banner, never the success one', async () => {
    seedEditorState({ corrected: { front: makeCrop(), back: null } })
    exportApi.exportPng.mockRejectedValue(new Error('boom'))
    render(() => (
      <WizardFinalStep onEditSide={() => {}} onAddBack={() => {}} onFinish={() => {}} />
    ))

    openMenu(EXPORT_BTN)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Descargar PNG (anverso)' }))
    await vi.waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Algo ha ido mal')
    })
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('success shows the saved banner', async () => {
    seedEditorState({ corrected: { front: makeCrop(), back: null } })
    render(() => (
      <WizardFinalStep onEditSide={() => {}} onAddBack={() => {}} onFinish={() => {}} />
    ))

    openMenu(EXPORT_BTN)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Descargar PNG (anverso)' }))
    await vi.waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('Listo')
    })
  })

  it('finish button calls onFinish', () => {
    seedEditorState({ corrected: { front: makeCrop(), back: null } })
    const onFinish = vi.fn()
    render(() => (
      <WizardFinalStep onEditSide={() => {}} onAddBack={() => {}} onFinish={onFinish} />
    ))

    fireEvent.click(buttonByText('Finalizar'))
    expect(onFinish).toHaveBeenCalledTimes(1)
  })

  describe('toolbar menus (docura pattern)', () => {
    it('opens and closes on toggle, with aria-expanded tracking', () => {
      seedEditorState({ corrected: { front: makeCrop(), back: null } })
      render(() => (
        <WizardFinalStep onEditSide={() => {}} onAddBack={() => {}} onFinish={() => {}} />
      ))

      const exportBtn = screen.getByRole('button', { name: EXPORT_BTN })
      expect(exportBtn.getAttribute('aria-expanded')).toBe('false')
      fireEvent.click(exportBtn)
      expect(exportBtn.getAttribute('aria-expanded')).toBe('true')
      expect(document.getElementById('export-menu')).not.toBeNull()
      fireEvent.click(exportBtn)
      expect(exportBtn.getAttribute('aria-expanded')).toBe('false')
      expect(document.getElementById('export-menu')).toBeNull()
    })

    it('outside pointerdown closes the menu without stealing focus', () => {
      seedEditorState({ corrected: { front: makeCrop(), back: null } })
      render(() => (
        <WizardFinalStep onEditSide={() => {}} onAddBack={() => {}} onFinish={() => {}} />
      ))

      fireEvent.click(screen.getByRole('button', { name: EXPORT_BTN }))
      expect(document.getElementById('export-menu')).not.toBeNull()
      fireEvent.pointerDown(document.body)
      expect(document.getElementById('export-menu')).toBeNull()
    })

    it('Escape closes the menu and restores focus to the button', () => {
      seedEditorState({ corrected: { front: makeCrop(), back: null } })
      render(() => (
        <WizardFinalStep onEditSide={() => {}} onAddBack={() => {}} onFinish={() => {}} />
      ))

      const shareBtn = screen.getByRole('button', { name: SHARE_BTN })
      fireEvent.click(shareBtn)
      expect(document.getElementById('share-menu')).not.toBeNull()
      // The menu consumes the Escape press: defaultPrevented so the native
      // <dialog> cancel (wizard close-confirm) does not also fire.
      const ev = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true })
      document.dispatchEvent(ev)
      expect(ev.defaultPrevented).toBe(true)
      expect(document.getElementById('share-menu')).toBeNull()
      expect(document.activeElement).toBe(shareBtn)
    })

    it('clicking a menu item closes the menu', async () => {
      seedEditorState({ corrected: { front: makeCrop(), back: null } })
      exportApi.shareOrDownload.mockResolvedValue('shared')
      render(() => (
        <WizardFinalStep onEditSide={() => {}} onAddBack={() => {}} onFinish={() => {}} />
      ))

      fireEvent.click(screen.getByRole('button', { name: SHARE_BTN }))
      fireEvent.click(screen.getByRole('menuitem', { name: 'Compartir imágenes' }))
      expect(document.getElementById('share-menu')).toBeNull()
    })

    it('share menu offers both PDF share and image share, PDF disabled with one side', () => {
      seedEditorState({ corrected: { front: makeCrop(), back: null } })
      render(() => (
        <WizardFinalStep onEditSide={() => {}} onAddBack={() => {}} onFinish={() => {}} />
      ))

      fireEvent.click(screen.getByRole('button', { name: SHARE_BTN }))
      expect(screen.getByRole('menuitem', { name: 'Compartir imágenes' })).not.toBeNull()
      expect(
        (screen.getByRole('menuitem', { name: 'Compartir PDF' }) as HTMLButtonElement).disabled,
      ).toBe(true)
    })
  })
})