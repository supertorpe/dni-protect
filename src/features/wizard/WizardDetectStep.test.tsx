import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render } from '@solidjs/testing-library'
import type { CornerPoints } from 'scanic'

// scanic's createCornerEditor needs a real canvas layer (jsdom has no 2D
// context) — mock it with an instance that records its options, the same
// pattern as CornerAdjust.test.tsx.
const scanic = vi.hoisted(() => {
  const editorInstance = {
    getCorners: vi.fn(),
    setCorners: vi.fn(),
    reset: vi.fn(),
    nudge: vi.fn(),
    refreshTheme: vi.fn(),
    confirm: vi.fn(),
    cancel: vi.fn(),
    destroy: vi.fn(),
  }
  const createCornerEditor = vi.fn((_options: unknown) => editorInstance)
  return { editorInstance, createCornerEditor }
})

vi.mock('scanic', () => ({
  createCornerEditor: scanic.createCornerEditor,
}))

// editor-state is mocked so the test controls cornerPending/detectedCorners/
// processing/sources directly and never triggers real crop/OCR pipelines. The
// mock factory exposes the signal setters as named exports for seeding.
vi.mock('../../models/editor-state', async () => {
  const { createSignal } = await import('solid-js')
  const [cornerPending, setCornerPending] = createSignal<unknown>(null)
  const [detectedCorners, setDetectedCorners] = createSignal<unknown>(null)
  const [processing, setProcessing] = createSignal(false)
  const [sources, setSources] = createSignal<Record<string, unknown>>({ front: null, back: null })
  const [lastConfirmedCorners, setLastConfirmedCorners] = createSignal<Record<string, unknown>>({
    front: null,
    back: null,
  })
  return {
    useEditorState: () => ({
      cornerPending,
      setPendingBitmap: setCornerPending,
      detectedCorners,
      clearDetectedCorners: () => setDetectedCorners(null),
      processing,
      sources,
      lastConfirmedCorners,
      sideCaptured: (s: string) => sources()[s] !== null,
    }),
    confirmManualCorners: vi.fn(async () => {}),
    // Test-only seeding handles (not part of the real module's surface).
    __setCornerPending: setCornerPending,
    __setDetectedCorners: setDetectedCorners,
    __setProcessing: setProcessing,
    __setSources: setSources,
    __setLastConfirmedCorners: setLastConfirmedCorners,
  }
})

import { WizardDetectStep } from './WizardDetectStep'
import * as editorState from '../../models/editor-state'

// The mock factory's extra seeding handles are not part of the real module's
// surface, so reach through an unchecked view of the (mocked) namespace.
const {
  confirmManualCorners,
  __setCornerPending,
  __setDetectedCorners,
  __setProcessing,
  __setSources,
  __setLastConfirmedCorners,
} = editorState as unknown as {
  confirmManualCorners: ReturnType<typeof vi.fn>
  __setCornerPending: (b: ImageBitmap | null) => void
  __setDetectedCorners: (c: CornerPoints | null) => void
  __setProcessing: (v: boolean) => void
  __setSources: (s: Record<string, ImageBitmap | null>) => void
  __setLastConfirmedCorners: (c: Record<string, CornerPoints | null>) => void
}

const CORNERS: CornerPoints = {
  topLeft: { x: 10, y: 12 },
  topRight: { x: 630, y: 12 },
  bottomRight: { x: 630, y: 380 },
  bottomLeft: { x: 10, y: 380 },
}

function fakeBitmap(width = 640, height = 400): ImageBitmap {
  return { width, height } as unknown as ImageBitmap
}

function setup(onRetake = vi.fn(), side: 'front' | 'back' = 'front') {
  const { container } = render(() => (
    <WizardDetectStep side={side} onRetake={onRetake} />
  ))
  return { container, onRetake }
}

function cornerEditorOptions(): Record<string, unknown> {
  expect(scanic.createCornerEditor).toHaveBeenCalled()
  return scanic.createCornerEditor.mock.calls.at(-1)![0] as Record<string, unknown>
}

beforeEach(() => {
  vi.clearAllMocks()
  __setCornerPending(null)
  __setDetectedCorners(null)
  __setProcessing(false)
  __setSources({ front: null, back: null })
  __setLastConfirmedCorners({ front: null, back: null })
})

describe('WizardDetectStep', () => {
  it('hands the pending bitmap to the corner editor as a canvas', () => {
    __setCornerPending(fakeBitmap(640, 400))
    const { container } = setup()

    const options = cornerEditorOptions()
    const image = options.image as HTMLCanvasElement
    expect(image).toBeInstanceOf(HTMLCanvasElement)
    expect(image.width).toBe(640)
    expect(image.height).toBe(400)
    // The step header carries the wizard step context.
    expect(container.textContent).toContain('Detectar')
    expect(container.textContent).toContain('Ajusta las esquinas manualmente')
  })

  it('seeds initialCorners from detectedCorners when detection trusted the quad', () => {
    __setCornerPending(fakeBitmap())
    __setDetectedCorners(CORNERS)
    setup()

    expect(cornerEditorOptions().corners).toEqual(CORNERS)
  })

  it('falls back to the default inset quad when detection produced no corners', () => {
    __setCornerPending(fakeBitmap(640, 400))
    setup()

    // 8% inset of 640×400, mapped TL/TR/BR/BL by the step.
    expect(cornerEditorOptions().corners).toEqual({
      topLeft: { x: 640 * 0.08, y: 400 * 0.08 },
      topRight: { x: 640 - 640 * 0.08, y: 400 * 0.08 },
      bottomRight: { x: 640 - 640 * 0.08, y: 400 - 400 * 0.08 },
      bottomLeft: { x: 640 * 0.08, y: 400 - 400 * 0.08 },
    })
  })

  it('confirming corners runs confirmManualCorners — the commit is the sole machine advancer (review I2)', () => {
    __setCornerPending(fakeBitmap())
    setup()

    const options = cornerEditorOptions()
    ;(options.onConfirm as (c: CornerPoints) => void)(CORNERS)

    // The step no longer pre-advances the wizard (props.onConfirm is gone):
    // finalizeSide inside confirmManualCorners advances detect → obfuscate
    // when the crop commits, so a refused/dropped commit can never leave
    // the machine ahead of the commit.
    expect(confirmManualCorners).toHaveBeenCalledWith(CORNERS)
  })

  it('registers a confirm action for the footer without lifting the editor instance', () => {
    __setCornerPending(fakeBitmap())
    const onConfirmReady = vi.fn()
    render(() => (
      <WizardDetectStep side="front" onRetake={vi.fn()} onConfirmReady={onConfirmReady} />
    ))

    // The step registers a plain confirm action so the WizardModal footer
    // can offer "Siguiente"; the CornerEditor instance itself stays inside
    // the step (F-09).
    expect(onConfirmReady).toHaveBeenCalledTimes(1)
    const confirm = onConfirmReady.mock.calls[0][0] as () => void
    confirm()
    expect(scanic.editorInstance.confirm).toHaveBeenCalledTimes(1)
  })

  it('the corner editor cancel routes to onRetake (keyboard Escape path)', () => {
    __setCornerPending(fakeBitmap())
    const { onRetake } = setup()

    // The in-step button row is gone; cancel now only arrives from scanic's
    // keyboard handling (Escape) through the editor options.
    const options = cornerEditorOptions()
    ;(options.onCancel as () => void)()

    expect(onRetake).toHaveBeenCalledTimes(1)
  })

  it('shows the processing banner while detection runs', () => {
    __setCornerPending(fakeBitmap())
    __setProcessing(true)
    const { container } = setup()

    expect(container.textContent).toContain('Detectando el documento')
  })

  it('guard: mounting without a pending bitmap sends the user back to capture', () => {
    // No bitmap seeded — the wizard landed on detect without a photo.
    const { onRetake } = setup()
    expect(onRetake).toHaveBeenCalledTimes(1)
  })

  it('guard does not fire while a bitmap is pending', () => {
    __setCornerPending(fakeBitmap())
    const { onRetake } = setup()
    expect(onRetake).not.toHaveBeenCalled()
  })

  // --- Review I2: navigation lives in the wizard footer ---

  it('renders no in-step navigation buttons — the footer owns them (review I2)', () => {
    __setCornerPending(fakeBitmap())
    __setProcessing(true)
    const { container } = setup()

    // Repetir/Reintentar/Continuar sin recortar are gone: the corner editor's
    // toolbar no longer carries apply/cancel, and the accept action is the
    // footer's "Siguiente" (disabled while processing — pinned in the
    // WizardModal tests). The step itself renders no buttons.
    expect(container.querySelectorAll('button')).toHaveLength(0)
  })

  // --- Review I3: revisit of a committed side (Back from obfuscate) ---

  it('revisit: a committed side re-seeds the corner editor from the side source (review I3)', () => {
    // Back from obfuscate lands on detect with no pending bitmap — the
    // photo lives in sources(). The editor must show the committed source
    // (not bounce to capture, not render a dead screen).
    const committed = fakeBitmap(640, 400)
    __setSources({ front: committed, back: null })
    const { onRetake } = setup()

    expect(onRetake).not.toHaveBeenCalled()
    const image = cornerEditorOptions().image as HTMLCanvasElement
    expect(image).toBeInstanceOf(HTMLCanvasElement)
    expect(image.width).toBe(640)
    expect(image.height).toBe(400)
  })

  it('revisit seeds cornerPending from the committed source so confirm/skip keep working (review I3)', () => {
    const committed = fakeBitmap()
    __setSources({ front: committed, back: null })
    setup()

    // The seeding effect parks the committed source in cornerPending — the
    // single working-photo signal confirmManualCorners reads.
    const { useEditorState } = editorState as unknown as {
      useEditorState: () => { cornerPending: () => unknown }
    }
    expect(useEditorState().cornerPending()).toBe(committed)
  })

  it('revisit seeds the previously confirmed rectangle, not the default inset', () => {
    // Back from obfuscate: detectedCorners was cleared on commit, but the
    // rectangle the user confirmed on step 2 must come back.
    const committed = fakeBitmap(640, 400)
    __setSources({ front: committed, back: null })
    __setLastConfirmedCorners({ front: CORNERS, back: null })
    setup()

    expect(cornerEditorOptions().corners).toEqual(CORNERS)
  })

  it('a fresh detection seed wins over the previously confirmed rectangle', () => {
    __setCornerPending(fakeBitmap())
    __setDetectedCorners(CORNERS)
    __setLastConfirmedCorners({
      front: {
        topLeft: { x: 1, y: 1 },
        topRight: { x: 639, y: 1 },
        bottomRight: { x: 639, y: 399 },
        bottomLeft: { x: 1, y: 399 },
      },
      back: null,
    })
    setup()

    expect(cornerEditorOptions().corners).toEqual(CORNERS)
  })

  it('guard fires only when the side has no photo at all (review I3)', () => {
    // Neither pending nor committed: the flow landed on detect without a
    // photo — capture is the only sane destination.
    const { onRetake } = setup()
    expect(onRetake).toHaveBeenCalledTimes(1)
  })

  it('guard does not fire for a committed side (revisit, review I3)', () => {
    __setSources({ front: fakeBitmap(), back: null })
    const { onRetake } = setup()
    expect(onRetake).not.toHaveBeenCalled()
  })

  // --- Review I8: the failed banner must not lie ---

  it('the failed banner stays hidden while detection is in progress (review I8)', () => {
    __setCornerPending(fakeBitmap())
    __setProcessing(true)
    const { container } = setup()

    // Happy path: the bitmap is pending and detection is still running —
    // no "detection failed" message next to the processing banner.
    expect(container.textContent).not.toContain('No pudimos detectar')
  })

  it('the failed banner shows when detection completed without corners (review I8)', () => {
    __setCornerPending(fakeBitmap())
    __setDetectedCorners(null)
    __setProcessing(false)
    const { container } = setup()

    expect(container.textContent).toContain('No pudimos detectar')
  })
})