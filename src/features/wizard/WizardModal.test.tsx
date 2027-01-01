import { describe, expect, it, vi, beforeEach } from 'vitest'
import { createSignal } from 'solid-js'
import { render, fireEvent, screen } from '@solidjs/testing-library'
import { WizardModal } from './WizardModal'
import {
  useEditorState,
  seedEditorState,
  applyDetection,
  applyAutoCaptureDetection,
} from '../../models/editor-state'
import {
  createWizardState,
  next,
  backAction,
  chooseFrontOnly,
  addBack,
  editSideFromFinal,
  type WizardState,
} from '../../models/wizard-state'
import { DEFAULT_WATERMARK } from '../../models/constants'
import { defaultBarsForSide } from '../../models/defaults'
import type { Quad, Side } from '../../models/types'

// applyDetection is mocked (it would pull in the detection service/WASM);
// everything else in editor-state stays real so the confirm logic can be
// seeded through the real signals.
vi.mock('../../models/editor-state', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../models/editor-state')>()
  return {
    ...actual,
    applyDetection: vi.fn(() => Promise.resolve()),
    applyAutoCaptureDetection: vi.fn(() => Promise.resolve()),
  }
})

// Step components are stubbed: this suite tests the SHELL (pills, footer,
// confirms, wiring), not the steps' internals (each has its own suite).
vi.mock('./WizardCaptureStep', () => ({
  WizardCaptureStep: (props: {
    side: Side
    onImageReady: (b: ImageBitmap, quad?: Quad) => void
    onImportPendingChange?: (pending: boolean) => void
  }) => (
    <div data-action="capture-step" data-side={props.side}>
      <button data-action="image-ready" onClick={() => props.onImageReady({ width: 320, height: 240 } as unknown as ImageBitmap)}>
        shot
      </button>
      <button
        data-action="image-ready-auto"
        onClick={() =>
          props.onImageReady(
            { width: 320, height: 240 } as unknown as ImageBitmap,
            [
              { x: 10, y: 20 },
              { x: 310, y: 20 },
              { x: 310, y: 220 },
              { x: 10, y: 220 },
            ],
          )
        }
      >
        auto
      </button>
      <button data-action="import-pending" onClick={() => props.onImportPendingChange?.(true)}>
        pending
      </button>
    </div>
  ),
}))

// The detect-step stub registers a fake confirm action so the footer's
// "Siguiente" wiring can be pinned without pulling in scanic.
const detectStub = vi.hoisted(() => {
  const confirm = vi.fn()
  return { confirm, editor: { confirm } }
})

vi.mock('./WizardDetectStep', async () => {
  const { onCleanup } = await import('solid-js')
  return {
    // The detect step no longer takes an onConfirm prop (review I2): the
    // commit (confirmManualCorners → finalizeSide) is the sole machine
    // advancer. It registers a domain confirm action (onConfirmReady) so
    // the shell footer can offer the accept action — the stub mirrors
    // that contract without pulling in scanic.
    WizardDetectStep: (props: {
      side: Side
      onRetake: () => void
      onConfirmReady?: (confirm: (() => void) | null) => void
    }) => {
      onCleanup(() => props.onConfirmReady?.(null))
      props.onConfirmReady?.(detectStub.confirm)
      return (
        <div data-action="detect-step" data-side={props.side}>
          <button data-action="detect-retake" onClick={props.onRetake}>retake</button>
        </div>
      )
    },
  }
})

vi.mock('./ObfuscateStep', () => ({
  // The step no longer takes onRetake: the in-step retake button was
  // removed — retaking a committed side goes through the wizard chrome
  // (the detect step's editor cancel), not an obfuscate-step shortcut.
  // It also no longer takes footer props (review I6): the shell owns the
  // footer; the step only hosts the Reverso switch and reports toggles.
  ObfuscateStep: (props: {
    side: Side
    includeBack: boolean
    onIncludeBackChange: (include: boolean) => void
    showIncludeBack: boolean
  }) => (
    <div
      data-action="obfuscate-step"
      data-side={props.side}
      data-show-include-back={String(props.showIncludeBack)}
    >
      <label>
        <input
          type="checkbox"
          data-action="include-back"
          checked={props.includeBack}
          onChange={(e) => props.onIncludeBackChange(e.currentTarget.checked)}
        />
        Reverso
      </label>
    </div>
  ),
}))

vi.mock('./WizardFinalStep', () => ({
  WizardFinalStep: (props: {
    onEditSide: (s: Side) => void
    onAddBack: () => void
    onFinish: () => void
  }) => (
    <div data-action="final-step">
      <button data-action="edit-front" onClick={() => props.onEditSide('front')}>ef</button>
      <button data-action="edit-back" onClick={() => props.onEditSide('back')}>eb</button>
      <button data-action="add-back" onClick={props.onAddBack}>ab</button>
      <button data-action="finish" onClick={props.onFinish}>fin</button>
    </div>
  ),
}))

function makeHarness(overrides: Partial<WizardState> = {}) {
  const [wiz, setWiz] = createSignal<WizardState>({ ...createWizardState(), ...overrides })
  const onClose = vi.fn()
  return {
    wiz,
    setWiz,
    onClose,
    wizardGo: () => setWiz((s) => next(s)),
    wizardBack: () => {
      const b = backAction(wiz())
      if (b !== 'close') setWiz(() => b)
    },
    wizardChooseFrontOnly: () => setWiz((s) => chooseFrontOnly(s)),
    wizardAddBack: () => setWiz((s) => addBack(s)),
    wizardEditSideFromFinal: (side: Side) => setWiz((s) => editSideFromFinal(s, side)),
    wizardRetake: () => setWiz((s) => ({ ...s, step: 'capture' })),
  }
}

type Harness = ReturnType<typeof makeHarness>

function renderModal(h: Harness) {
  const { container } = render(() => (
    <WizardModal
      onClose={h.onClose}
      wizard={h.wiz}
      wizardGo={h.wizardGo}
      wizardBack={h.wizardBack}
      wizardChooseFrontOnly={h.wizardChooseFrontOnly}
      wizardAddBack={h.wizardAddBack}
      wizardEditSideFromFinal={h.wizardEditSideFromFinal}
      wizardRetake={h.wizardRetake}
    />
  ))
  return container
}

function clickX(container: HTMLElement) {
  const x = container.querySelector('button[aria-label="Cerrar"]') as HTMLButtonElement
  if (!x) throw new Error('no close button')
  fireEvent.click(x)
}

function pressEscape(container: HTMLElement) {
  const dialog = container.querySelector('dialog')
  if (!dialog) throw new Error('no dialog')
  dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
}

function clickAction(container: HTMLElement, action: string) {
  const el = container.querySelector(`[data-action="${action}"]`) as HTMLElement
  if (!el) throw new Error(`no element with data-action="${action}"`)
  fireEvent.click(el)
}

const state = useEditorState()

function normalizeEditorState() {
  seedEditorState({ sources: { front: null, back: null } })
  seedEditorState({ corrected: { front: null, back: null } })
  seedEditorState({ bars: { front: [], back: [] } })
  seedEditorState({ watermark: { front: { ...DEFAULT_WATERMARK }, back: { ...DEFAULT_WATERMARK } } })
  seedEditorState({ suggestions: { front: [], back: [] } })
  seedEditorState({ cornerPending: null })
  seedEditorState({ detectedCorners: null })
  seedEditorState({ side: 'front' })
  seedEditorState({ error: null })
  seedEditorState({ processing: false })
}

beforeEach(() => {
  normalizeEditorState()
  vi.mocked(applyDetection).mockClear()
})

describe('WizardModal — header', () => {
  it('renders 4 step pills with the current one highlighted, plus side title', () => {
    const h = makeHarness({ step: 'detect' })
    const container = renderModal(h)

    const pills = container.querySelectorAll('ol li')
    expect(pills).toHaveLength(4)

    const detectPill = [...pills].find((li) => li.textContent?.includes('Detectar'))
    const capturePill = [...pills].find((li) => li.textContent?.includes('Capturar'))
    expect(detectPill!.querySelector('span')!.className).toContain('bg-ink')
    expect(capturePill!.querySelector('span')!.className).not.toContain('bg-ink')

    expect(container.textContent).toContain('Paso 2 de 4')
    expect(container.textContent).toContain('Anverso')
  })

  it('shows the side name on per-side steps and no side on final', () => {
    const h = makeHarness({ step: 'final', frontDone: true })
    const container = renderModal(h)
    expect(container.textContent).toContain('Paso 4 de 4')
    // Final is side-agnostic: the front/back label is absent.
    expect(container.querySelector('p')!.textContent).not.toContain('Anverso')
  })
})

describe('WizardModal — step content', () => {
  it('switches content per step', () => {
    const h = makeHarness()
    const container = renderModal(h)
    expect(container.querySelector('[data-action="capture-step"]')).toBeTruthy()

    h.setWiz((s) => ({ ...s, step: 'detect' }))
    expect(container.querySelector('[data-action="capture-step"]')).toBeNull()
    expect(container.querySelector('[data-action="detect-step"]')).toBeTruthy()

    h.setWiz((s) => ({ ...s, step: 'obfuscate' }))
    expect(container.querySelector('[data-action="obfuscate-step"]')).toBeTruthy()

    h.setWiz((s) => ({ ...s, step: 'final' }))
    expect(container.querySelector('[data-action="obfuscate-step"]')).toBeNull()
    expect(container.querySelector('[data-action="final-step"]')).toBeTruthy()
  })

  it('passes the wizard side down to each step', () => {
    const h = makeHarness({ side: 'back', step: 'detect' })
    const container = renderModal(h)
    expect(container.querySelector('[data-action="detect-step"]')!.getAttribute('data-side')).toBe('back')
  })

  it('image-ready seeds cornerPending, advances to detect and runs detection', () => {
    const h = makeHarness()
    const container = renderModal(h)

    clickAction(container, 'image-ready')

    expect(h.wiz().step).toBe('detect')
    expect(state.cornerPending()).not.toBeNull()
    expect(state.cornerPending()!.width).toBe(320)
    expect(applyDetection).toHaveBeenCalledTimes(1)
  })

  it('auto-capture with a preview quad routes to auto-capture detection, not the manual path', () => {
    const h = makeHarness()
    const container = renderModal(h)

    clickAction(container, 'image-ready-auto')

    expect(h.wiz().step).toBe('detect')
    expect(applyAutoCaptureDetection).toHaveBeenCalledTimes(1)
    expect(applyAutoCaptureDetection).toHaveBeenCalledWith(
      expect.objectContaining({ width: 320, height: 240 }),
      [
        { x: 10, y: 20 },
        { x: 310, y: 20 },
        { x: 310, y: 220 },
        { x: 10, y: 220 },
      ],
    )
    expect(applyDetection).not.toHaveBeenCalled()
  })

  it('image-ready cancels in-flight work before advancing (review C1)', () => {
    const h = makeHarness()
    const container = renderModal(h)
    // Simulate an in-flight detection/crop from a previous photo.
    seedEditorState({ processing: true })

    clickAction(container, 'image-ready')

    expect(h.wiz().step).toBe('detect')
    expect(applyDetection).toHaveBeenCalledTimes(1)
    // The stale spinner is cleared before the new detection starts; without
    // the cancel, processing would stay true and applyDetection's
    // re-entrancy guard would silently drop the new photo's detection.
    expect(state.processing()).toBe(false)
  })

  it('keeps editor-state side synced with the wizard side', async () => {
    const h = makeHarness({ side: 'back', step: 'detect' })
    renderModal(h)
    await vi.waitFor(() => {
      expect(state.side()).toBe('back')
    })
  })
})

describe('WizardModal — footer', () => {
  it('footer Next label derives from state: front-obfuscate offers the merged Siguiente', () => {
    const h = makeHarness({ step: 'obfuscate' })
    const container = renderModal(h)
    expect(screen.getByText('Siguiente').closest('button')).toBeTruthy()
    // The Reverso switch is visible on front-obfuscate with the back pending.
    expect(container.querySelector('[data-action="obfuscate-step"]')!.getAttribute('data-show-include-back')).toBe('true')
  })

  it('footer Next label: back already done → review & share, not the back pass', () => {
    const h = makeHarness({ step: 'obfuscate', backDone: true })
    renderModal(h)
    expect(screen.getByText('Revisar y compartir').closest('button')).toBeTruthy()
    expect(screen.queryByText('Siguiente')).toBeNull()
  })

  it('footer Next label: back pass → review & share', () => {
    const h = makeHarness({ side: 'back', step: 'obfuscate' })
    renderModal(h)
    expect(screen.getByText('Revisar y compartir').closest('button')).toBeTruthy()
  })

  it('no footer primary on capture/final steps (detect carries its own confirm)', () => {
    const h = makeHarness({ step: 'capture' })
    const container = renderModal(h)
    expect(container.querySelector('footer')!.querySelector('.btn-primary')).toBeNull()

    h.setWiz((s) => ({ ...s, step: 'final', frontDone: true }))
    expect(container.querySelector('footer')!.querySelector('.btn-primary')).toBeNull()
  })

  it('detect footer offers "Siguiente" wired to the detect step confirm action', () => {
    const h = makeHarness({ step: 'detect' })
    renderModal(h)

    detectStub.confirm.mockClear()
    fireEvent.click(screen.getByText('Siguiente'))

    // The footer calls confirm() on the editor instance the detect step
    // lifted; the real confirm fires onConfirm → confirmManualCorners.
    expect(detectStub.confirm).toHaveBeenCalledTimes(1)
  })

  it('detect footer "Siguiente" is disabled while a detection/crop runs', () => {
    const h = makeHarness({ step: 'detect' })
    renderModal(h)
    seedEditorState({ processing: true })

    const btn = screen.getByText('Siguiente') as HTMLButtonElement
    expect(btn.disabled).toBe(true)
  })

  it('the Reverso switch appears only on front-obfuscate without backDone', () => {
    const h = makeHarness({ step: 'obfuscate' })
    const container = renderModal(h)
    const step = () => container.querySelector('[data-action="obfuscate-step"]')
    expect(step()!.getAttribute('data-show-include-back')).toBe('true')

    h.setWiz((s) => ({ ...s, backDone: true }))
    expect(step()!.getAttribute('data-show-include-back')).toBe('false')

    h.setWiz((s) => ({ ...s, backDone: false, side: 'back' }))
    expect(step()!.getAttribute('data-show-include-back')).toBe('false')
  })

  it('Siguiente with the switch ON (default) advances into the back pass', () => {
    const h = makeHarness({ step: 'obfuscate' })
    renderModal(h)

    fireEvent.click(screen.getByText('Siguiente'))
    expect(h.wiz().side).toBe('back')
    expect(h.wiz().step).toBe('capture')
  })

  it('Siguiente with the switch OFF jumps to final and sets frontOnly', () => {
    const h = makeHarness({ step: 'obfuscate' })
    const container = renderModal(h)

    const box = container.querySelector('[data-action="include-back"]') as HTMLInputElement
    expect(box.checked).toBe(true)
    fireEvent.click(box) // uncheck → finish front-only
    fireEvent.click(screen.getByText('Siguiente'))
    expect(h.wiz().step).toBe('final')
    expect(h.wiz().frontOnly).toBe(true)
  })

  it('the switch resets to checked when the front-obfuscate step is re-entered', () => {
    const h = makeHarness({ step: 'obfuscate' })
    const container = renderModal(h)

    fireEvent.click(container.querySelector('[data-action="include-back"]') as HTMLInputElement) // OFF
    // Leave (to final via front-only) and come back to front-obfuscate.
    fireEvent.click(screen.getByText('Siguiente'))
    expect(h.wiz().step).toBe('final')
    h.setWiz((s) => ({ ...s, step: 'obfuscate', frontDone: true })) // edit-side-style re-entry
    const box = container.querySelector('[data-action="include-back"]') as HTMLInputElement
    expect(box.checked).toBe(true)
  })

  it('Back on the first capture position requests close (no work → straight close)', () => {
    const h = makeHarness()
    renderModal(h)

    fireEvent.click(screen.getByText('Atrás'))
    expect(h.onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('¿Descartar el progreso?')).toBeNull()
  })

  it('Back from the back capture returns to the front obfuscate step', () => {
    const h = makeHarness({ side: 'back', step: 'capture' })
    renderModal(h)

    fireEvent.click(screen.getByText('Atrás'))
    expect(h.wiz().side).toBe('front')
    expect(h.wiz().step).toBe('obfuscate')
  })
})

describe('WizardModal — discard confirms', () => {
  it('X on the final step opens the discard confirm; confirm closes, cancel stays', () => {
    const h = makeHarness({ step: 'final', frontDone: true })
    const container = renderModal(h)

    clickX(container)
    expect(screen.getByText('¿Descartar el progreso?')).toBeTruthy()

    fireEvent.click(screen.getByText('Cancelar'))
    expect(h.onClose).not.toHaveBeenCalled()
    expect(screen.queryByText('¿Descartar el progreso?')).toBeNull()

    clickX(container)
    fireEvent.click(screen.getByText('Descartar'))
    expect(h.onClose).toHaveBeenCalledTimes(1)
  })

  it('X with a pending photo (captured, not finalized) confirms', () => {
    const h = makeHarness({ step: 'detect' })
    const container = renderModal(h)
    seedEditorState({ cornerPending: { width: 10, height: 10 } as unknown as ImageBitmap })

    clickX(container)
    expect(screen.getByText('¿Descartar el progreso?')).toBeTruthy()
    expect(h.onClose).not.toHaveBeenCalled()
  })

  it('a pending import decode counts as unsaved work on close (review I5)', () => {
    const h = makeHarness()
    const container = renderModal(h)

    // The capture step reports an in-flight decode (file selected, not yet
    // committed): closing must confirm, not silently discard the intent.
    clickAction(container, 'import-pending')
    clickX(container)
    expect(screen.getByText('¿Descartar el progreso?')).toBeTruthy()
    expect(h.onClose).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('Descartar'))
    expect(h.onClose).toHaveBeenCalledTimes(1)
  })

  it('X with edited bars on a finalized side confirms', () => {
    const h = makeHarness({ step: 'obfuscate' })
    const container = renderModal(h)
    seedEditorState({ sources: { front: { width: 10, height: 10 } as unknown as ImageBitmap, back: null } })
    seedEditorState({ bars: { front: [{ id: 'x', side: 'front', x: 0.9, y: 0.9, w: 0.01, h: 0.01, source: 'manual' }], back: [] } })

    clickX(container)
    expect(screen.getByText('¿Descartar el progreso?')).toBeTruthy()
  })

  it('Escape follows the same close-confirm path', () => {
    const h = makeHarness({ step: 'detect' })
    const container = renderModal(h)
    seedEditorState({ cornerPending: { width: 10, height: 10 } as unknown as ImageBitmap })

    pressEscape(container)
    expect(screen.getByText('¿Descartar el progreso?')).toBeTruthy()

    fireEvent.click(screen.getByText('Descartar'))
    expect(h.onClose).toHaveBeenCalledTimes(1)
  })

  it('Escape on a fresh wizard closes straight away', () => {
    const h = makeHarness()
    const container = renderModal(h)

    pressEscape(container)
    expect(h.onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('¿Descartar el progreso?')).toBeNull()
  })
})

describe('WizardModal — retake confirm', () => {
  // The in-step retake button is gone from obfuscate; the remaining retake
  // path is the detect step's corner-editor cancel (Escape → onCancel →
  // onRetake → requestRetake), so these drive the shell through the stub's
  // detect-retake button.
  it('retake with default bars only goes straight back to capture', () => {
    const h = makeHarness({ step: 'detect' })
    const container = renderModal(h)
    // Finalized side with DEFAULT bars and default watermark = no edits.
    seedEditorState({ sources: { front: { width: 10, height: 10 } as unknown as ImageBitmap, back: null } })
    seedEditorState({ bars: { front: defaultBarsForSide('front'), back: [] } })

    clickAction(container, 'detect-retake')
    expect(screen.queryByText('¿Reemplazar esta foto?')).toBeNull()
    expect(h.wiz().step).toBe('capture')
  })

  it('retake with a non-default bar confirms first', () => {
    const h = makeHarness({ step: 'detect' })
    const container = renderModal(h)
    seedEditorState({ sources: { front: { width: 10, height: 10 } as unknown as ImageBitmap, back: null } })
    seedEditorState({ bars: {
      front: [{ id: 'custom', side: 'front', x: 0.1, y: 0.1, w: 0.2, h: 0.1, source: 'manual' }],
      back: [],
    } })

    clickAction(container, 'detect-retake')
    expect(screen.getByText('¿Reemplazar esta foto?')).toBeTruthy()
    expect(h.wiz().step).toBe('detect')

    fireEvent.click(screen.getByText('Reemplazar'))
    expect(h.wiz().step).toBe('capture')
  })

  it('retake with edited watermark text confirms', () => {
    const h = makeHarness({ step: 'detect' })
    const container = renderModal(h)
    seedEditorState({ sources: { front: { width: 10, height: 10 } as unknown as ImageBitmap, back: null } })
    seedEditorState({ bars: { front: defaultBarsForSide('front'), back: [] } })
    seedEditorState({ watermark: { front: { ...DEFAULT_WATERMARK, text: 'USO EXCLUSIVO' }, back: { ...DEFAULT_WATERMARK } } })

    clickAction(container, 'detect-retake')
    expect(screen.getByText('¿Reemplazar esta foto?')).toBeTruthy()
  })

  it('retake cancel stays on detect', () => {
    const h = makeHarness({ step: 'detect' })
    const container = renderModal(h)
    seedEditorState({ sources: { front: { width: 10, height: 10 } as unknown as ImageBitmap, back: null } })
    seedEditorState({ bars: {
      front: [{ id: 'custom', side: 'front', x: 0.1, y: 0.1, w: 0.2, h: 0.1, source: 'manual' }],
      back: [],
    } })

    clickAction(container, 'detect-retake')
    fireEvent.click(screen.getByText('Cancelar'))
    expect(screen.queryByText('¿Reemplazar esta foto?')).toBeNull()
    expect(h.wiz().step).toBe('detect')
  })
})

describe('WizardModal — final step wiring', () => {
  it('edit jump enters the side obfuscate step and Back returns to final', () => {
    const h = makeHarness({ step: 'final', frontDone: true, backDone: true })
    const container = renderModal(h)

    clickAction(container, 'edit-back')
    expect(h.wiz().step).toBe('obfuscate')
    expect(h.wiz().side).toBe('back')
    expect(h.wiz().editFromFinal).toBe(true)

    // Back from an edit jump returns to Final, not the linear previous step.
    fireEvent.click(screen.getByText('Atrás'))
    expect(h.wiz().step).toBe('final')
  })

  it('add-back from final enters the back capture and clears frontOnly', () => {
    const h = makeHarness({ step: 'final', frontDone: true, frontOnly: true })
    const container = renderModal(h)

    clickAction(container, 'add-back')
    expect(h.wiz().side).toBe('back')
    expect(h.wiz().step).toBe('capture')
    expect(h.wiz().frontOnly).toBe(false)
  })

  it('finish closes the wizard', () => {
    const h = makeHarness({ step: 'final', frontDone: true })
    const container = renderModal(h)

    clickAction(container, 'finish')
    expect(h.onClose).toHaveBeenCalledTimes(1)
  })
})