import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent } from '@solidjs/testing-library'
import { ObfuscateStep } from './ObfuscateStep'
import { useEditorState,
  seedEditorState, setHighAccuracy } from '../../models/editor-state'
import { DEFAULT_WATERMARK, WATERMARK_FONT_STEP } from '../../models/constants'
import { defaultBarsForSide } from '../../models/defaults'
import type { CropResult, DetectedField } from '../../models/types'

// The real editor-state is used: every UI action in this step is a pure state
// mutation (no service is triggered), so behavioral assertions on the store
// are stronger than call spies. State is normalized between tests.
const state = useEditorState()

function makeCrop(width = 940, height = 576): CropResult {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return {
    canvas,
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

function normalizeState() {
  seedEditorState({ corrected: { front: makeCrop(), back: null } })
  seedEditorState({ bars: { front: [], back: [] } })
  seedEditorState({ bw: { front: false, back: false } })
  seedEditorState({ watermark: { front: { ...DEFAULT_WATERMARK }, back: { ...DEFAULT_WATERMARK } } })
  seedEditorState({ suggestions: { front: [], back: [] } })
  seedEditorState({ error: null })
  seedEditorState({ processing: false })
  setHighAccuracy(false)
}

function setup(
  side: 'front' | 'back' = 'front',
  overrides: { includeBack?: boolean; showIncludeBack?: boolean; onIncludeBackChange?: (v: boolean) => void } = {},
) {
  const onIncludeBackChange = overrides.onIncludeBackChange ?? vi.fn()
  const { container } = render(() => (
    <ObfuscateStep
      side={side}
      includeBack={overrides.includeBack ?? true}
      onIncludeBackChange={onIncludeBackChange}
      showIncludeBack={overrides.showIncludeBack ?? true}
    />
  ))
  return { container, onIncludeBackChange }
}

function buttonByText(container: HTMLElement, label: string): HTMLButtonElement {
  const btn = [...container.querySelectorAll('button')].find((b) =>
    b.textContent?.includes(label),
  ) as HTMLButtonElement | undefined
  if (!btn) throw new Error(`no button containing "${label}"`)
  return btn
}

function checkboxByLabel(container: HTMLElement, label: string): HTMLInputElement {
  const lab = [...container.querySelectorAll('label')].find((l) =>
    l.textContent?.includes(label),
  )
  const input = lab?.querySelector('input')
  if (!input) throw new Error(`no checkbox in label "${label}"`)
  return input as HTMLInputElement
}

beforeEach(() => {
  normalizeState()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('ObfuscateStep', () => {
  it('shows an OCR progress bar with percentage while OCR runs', () => {
    seedEditorState({ ocrBusy: true, ocrStage: 'models', ocrProgress: 42 })

    const { container } = setup()

    const bar = container.querySelector('[role="progressbar"]')
    expect(bar?.getAttribute('aria-valuenow')).toBe('42')
    expect(bar?.firstElementChild?.getAttribute('style')).toContain('width: 42%')
    expect(container.textContent).toContain('42%')
  })

  it('renders the canvas stage and watermark input; the suggestions card stays hidden', () => {
    // SHOW_OCR_SUGGESTIONS = false: the list and its actions are kept in the
    // code, but the card must not render even with suggestions in store.
    const suggestion: DetectedField = {
      id: 's1',
      label: 'DNI',
      box: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
        { x: 0, y: 10 },
      ],
      text: 'DNI',
      confidence: 0.9,
      side: 'front',
      pass: 'normal',
    }
    seedEditorState({ suggestions: { front: [suggestion], back: [] } })

    const { container } = setup()

    expect(container.querySelector('canvas')).not.toBeNull()
    expect(container.querySelector('input[type="text"]')).not.toBeNull()
    expect(container.textContent).not.toContain('Sugerencias')
  })

  it('renders no retake button — a committed side is replaced through the wizard chrome', () => {
    const { container } = setup()

    // The old "Re-tomar / importar foto" button is gone: retaking happens
    // via the wizard's retake confirm dialog (close → re-capture flow),
    // not an in-step shortcut next to the editing controls.
    const hasRetake = [...container.querySelectorAll('button')].some((b) =>
      b.textContent?.includes('Re-tomar'),
    )
    expect(hasRetake).toBe(false)
  })

  it('the B&W toggle flips only the current side', () => {
    const { container } = setup('front')

    fireEvent.click(checkboxByLabel(container, 'Blanco y negro'))

    expect(state.bw().front).toBe(true)
    expect(state.bw().back).toBe(false)
  })

  it('hides the high-accuracy toggle for now (SHOW_HIGH_ACCURACY = false)', () => {
    // The handler and warning flow are kept in the code, but the toggle
    // must not render: the label is absent from the step.
    const { container } = setup()
    expect(container.textContent).not.toContain('Alta precisión')
  })

  it('the Reverso switch reports toggles and honours its initial state', () => {
    const onIncludeBackChange = vi.fn()
    const { container } = setup('front', { includeBack: true, onIncludeBackChange })
    const box = checkboxByLabel(container, 'Reverso')
    expect(box.checked).toBe(true)

    fireEvent.click(box)
    expect(onIncludeBackChange).toHaveBeenCalledWith(false)
  })

  it('the Reverso switch hides when the back pass is not pending', () => {
    const { container } = setup('front', { showIncludeBack: false })
    expect(checkboxByLabel.length).toBeGreaterThan(0) // helper intact
    const labels = [...container.querySelectorAll('label')].map((l) => l.textContent)
    expect(labels.some((l) => l?.includes('Reverso'))).toBe(false)
  })

  it('add-bar appends a centered manual bar for the side', () => {
    const { container } = setup()

    fireEvent.click(buttonByText(container, 'Añadir barra'))

    const bars = state.bars().front
    expect(bars).toHaveLength(1)
    expect(bars[0]).toMatchObject({
      x: 0.4,
      y: 0.4,
      w: 0.2,
      h: 0.1,
      side: 'front',
      source: 'manual',
    })
  })

  it('toggles add-bar to remove-bar when a bar is selected', () => {
    // Seed one bar so we can select it.
    seedEditorState({
      bars: {
        front: [{ id: 'bar-1', side: 'front', x: 0.3, y: 0.4, w: 0.2, h: 0.1, source: 'manual' }],
        back: [],
      },
    })
    const { container } = setup()

    const addBtn = buttonByText(container, 'Añadir barra')
    // Select the bar (pointerdown on the bar element).
    const barEl = container.querySelector('.cursor-move') as HTMLElement
    expect(barEl).not.toBeNull()
    barEl.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 250, clientY: 150 }))

    // Button becomes "Quitar barra" with red styling.
    expect(addBtn.textContent).toContain('Quitar')
    expect(addBtn.className).toContain('border-red-500')
    expect(addBtn.className).toContain('text-red-600')

    // Clicking removes the selected bar.
    fireEvent.click(addBtn)
    expect(state.bars().front).toHaveLength(0)
    // Button returns to add mode.
    expect(addBtn.textContent).toContain('Añadir barra')
  })

  it('reset restores the side default bars', () => {
    seedEditorState({ bars: {
      front: [
        { id: 'custom', side: 'front', x: 0.1, y: 0.1, w: 0.2, h: 0.1, source: 'manual' },
      ],
      back: [],
    } })
    const { container } = setup()

    fireEvent.click(buttonByText(container, 'Restaurar valores'))

    expect(state.bars().front).toEqual(defaultBarsForSide('front'))
  })

  it('renders nothing when the side has no corrected crop', () => {
    // The wizard never lands on obfuscate without a corrected side; the
    // guard renders nothing rather than a side-missing placeholder.
    seedEditorState({ corrected: { front: null, back: makeCrop() } })

    const { container } = setup()

    expect(container.querySelector('canvas')).toBeNull()
    expect(container.querySelector('input[type="text"]')).toBeNull()
    expect(container.querySelectorAll('button')).toHaveLength(0)
  })

  it('watermark text and font controls write to the current side', () => {
    // Seed the back side too — normalizeState only crops the front.
    seedEditorState({ corrected: { front: makeCrop(), back: makeCrop(640, 400) } })
    const { container } = setup('back')

    const input = container.querySelector('input[type="text"]') as HTMLInputElement
    fireEvent.input(input, { target: { value: 'USO EXCLUSIVO' } })
    expect(state.watermark().back.text).toBe('USO EXCLUSIVO')

    fireEvent.click(buttonByText(container, 'A+'))
    expect(state.watermark().back.fontSize).toBeCloseTo(
      DEFAULT_WATERMARK.fontSize + WATERMARK_FONT_STEP,
    )

    fireEvent.click(buttonByText(container, 'A−'))
    expect(state.watermark().back.fontSize).toBeCloseTo(DEFAULT_WATERMARK.fontSize)
  })
})