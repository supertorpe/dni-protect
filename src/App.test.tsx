import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, fireEvent, screen } from '@solidjs/testing-library'

// PwaPrompts pulls in the Vite virtual PWA module (virtual:pwa-register/solid),
// which has no counterpart in the test pipeline. The app shell under test is
// the wizard wiring, not the install prompts.
vi.mock('./components/PwaPrompts', () => ({ default: () => null }))

// Heavy services are stubbed; the wizard steps render for real so the flow
// can be driven end-to-end through the real editor-state machine. jsdom has
// no createImageBitmap, so the file decode is stubbed to a fake bitmap.
vi.mock('./services/document-detection.service', () => ({
  detectDocument: vi.fn().mockResolvedValue({
    status: 'not-found',
    corners: null,
    confidence: 0,
    width: 1000,
    height: 600,
  }),
  warmupDetection: vi.fn().mockResolvedValue(true),
}))
vi.mock('./services/ocr/ocr.service', () => {
  class OcrTerminatedError extends Error {
    constructor() {
      super('OCR terminated')
      this.name = 'OcrTerminatedError'
    }
  }
  return {
    runOcr: vi.fn().mockResolvedValue({ fields: [], mrz: null, pass: 'normal', durationMs: 1 }),
    terminateOcr: vi.fn(),
    cancelOcr: vi.fn(),
    warmOcr: vi.fn(),
    OcrTerminatedError,
  }
})
vi.mock('./features/capture/captureImage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./features/capture/captureImage')>()
  return {
    ...actual,
    decodeImageFile: vi.fn(async () => ({ width: 1000, height: 600, close() {} })),
  }
})
// scanic's real corner editor needs a 2D canvas context (jsdom throws
// "Failed to create 2D canvas context for source image"). Fake instance:
// confirm() replays scanic's real contract — fire onConfirm with the
// current corners and return them — so the wizard footer's "Siguiente"
// drives the commit through the real editor-state machine.
vi.mock('scanic', async (importOriginal) => {
  const actual = await importOriginal<typeof import('scanic')>()
  return {
    ...actual,
    createCornerEditor: (options: CornerEditorOptions): CornerEditor => {
      const corners = options.corners ?? {
        topLeft: { x: 0, y: 0 },
        topRight: { x: 1, y: 0 },
        bottomRight: { x: 1, y: 1 },
        bottomLeft: { x: 0, y: 1 },
      }
      return {
        getCorners: () => corners,
        setCorners: () => false,
        reset: () => {},
        nudge: () => false,
        refreshTheme: () => {},
        confirm: () => {
          options.onConfirm?.(corners)
          return corners
        },
        cancel: () => {},
        destroy: () => {},
      }
    },
  }
})

import App from './App'
import { es } from './i18n/es'
import { useEditorState,
  seedEditorState, wizardReset } from './models/editor-state'
import { Layout } from './components/Layout'
import type { CornerEditor, CornerEditorOptions } from 'scanic'

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe('App shell', () => {
  afterEach(() => {
    wizardReset()
    vi.clearAllMocks()
  })

  it('renders the start screen inside the Layout', () => {
    const { container } = render(() => <App />)
    expect(container.querySelector('h1')?.textContent).toBe('DNI Protect')
    expect(container.textContent).toContain(es['home.start'])
    expect(container.textContent).toContain(es['home.privacyNote'])
    // Topbar ships inside Layout: language menu + theme toggle + GitHub link.
    expect(container.querySelector('[aria-label="Idioma"]')).not.toBeNull()
  })

  it('the wizard modal is closed until the start button is pressed', () => {
    const { container } = render(() => <App />)
    expect(container.querySelector('dialog')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: es['home.start'] }))
    expect(container.querySelector('dialog')).not.toBeNull()
    expect(container.textContent).toContain(es['wizard.stepCapture'])
  })

  it('closing the wizard resets the state and returns to the start screen', () => {
    const { container } = render(() => <App />)
    const state = useEditorState()
    seedEditorState({ side: 'front' })

    fireEvent.click(screen.getByRole('button', { name: es['home.start'] }))
    expect(container.querySelector('dialog')).not.toBeNull()

    // Escape on a fresh wizard (no work) closes straight away.
    const dialog = container.querySelector('dialog')!
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }))

    expect(container.querySelector('dialog')).toBeNull()
    expect(container.textContent).toContain(es['home.start'])
    expect(state.side()).toBe('front')
  })

  it('wizard flow smoke: capture → detect → obfuscate → next → back capture → final', async () => {
    const { container } = render(() => <App />)
    const state = useEditorState()

    // Open the wizard.
    fireEvent.click(screen.getByRole('button', { name: es['home.start'] }))

    // Capture step: import a photo (jsdom has no camera; the import card
    // exposes the file input).
    const file = container.querySelector('input[type="file"]')
    expect(file).not.toBeNull()
    fireEvent.change(file!, {
      target: { files: [new File([new Uint8Array([1])], 'front.jpg', { type: 'image/jpeg' })] },
    })
    await tick()

    // → detect step (detection not-found → corner editor with the bitmap).
    expect(state.wizard().step).toBe('detect')
    expect(state.cornerPending()).not.toBeNull()

    // Accept via the footer's "Siguiente": confirm() on the lifted editor
    // instance fires onConfirm → confirmManualCorners. jsdom has no 2d
    // context, so the perspective crop throws and the commit falls back to
    // the identity crop — the machine advances either way.
    fireEvent.click(screen.getByText(es['wizard.next']))
    await tick()
    expect(state.wizard().step).toBe('obfuscate')
    expect(state.wizard().side).toBe('front')
    expect(state.wizard().frontDone).toBe(true)

    // Footer "Siguiente" (Reverso switch ON) → back capture.
    fireEvent.click(container.querySelector('footer .btn-primary')!)
    expect(state.wizard().side).toBe('back')
    expect(state.wizard().step).toBe('capture')

    // Import the back photo.
    const backFile = container.querySelector('input[type="file"]')
    fireEvent.change(backFile!, {
      target: { files: [new File([new Uint8Array([2])], 'back.jpg', { type: 'image/jpeg' })] },
    })
    await tick()
    fireEvent.click(screen.getByText(es['wizard.next']))
    await tick()
    expect(state.wizard().step).toBe('obfuscate')
    expect(state.wizard().side).toBe('back')
    expect(state.wizard().backDone).toBe(true)

    // Footer "Revisar y compartir" → final.
    fireEvent.click(container.querySelector('footer .btn-primary')!)
    expect(state.wizard().step).toBe('final')
    expect(container.textContent).toContain(es['wizard.stepFinal'])
  })
})

describe('Layout', () => {
  it('renders children inside main', () => {
    const { container } = render(() => (
      <Layout>
        <p data-testid="child">hola</p>
      </Layout>
    ))
    expect(container.querySelector('[data-testid="child"]')).not.toBeNull()
  })
})