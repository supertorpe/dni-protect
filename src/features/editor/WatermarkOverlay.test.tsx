import { describe, expect, it, vi } from 'vitest'
import { createSignal } from 'solid-js'
import { render } from '@solidjs/testing-library'
import { WatermarkOverlay } from './WatermarkOverlay'
import { DEFAULT_WATERMARK } from '../../models/constants'
import type { WatermarkState } from '../../models/types'

function setup(wm: WatermarkState) {
  const onPatch = vi.fn()
  const { container } = render(() => (
    <div style={{ position: 'relative', width: '400px', height: '240px' }}>
      <WatermarkOverlay watermark={wm} onPatch={onPatch} />
    </div>
  ))
  const root = container.querySelector('.absolute.inset-0') as HTMLElement
  return { container, root, onPatch }
}

// Reactive parent: onPatch feeds the patched state back into props, exactly
// like the real store. Without it the component's props never change and a
// cumulative-delta bug is invisible (the drift tests would pass by accident).
function setupReactive(initial: WatermarkState) {
  const [wm, setWm] = createSignal(initial)
  const onPatch = vi.fn((patch: Partial<WatermarkState>) =>
    setWm((s) => ({ ...s, ...patch })),
  )
  const { container } = render(() => (
    <div style={{ position: 'relative', width: '400px', height: '240px' }}>
      <WatermarkOverlay watermark={wm()} onPatch={onPatch} />
    </div>
  ))
  const root = container.querySelector('.absolute.inset-0') as HTMLElement
  return { container, root, onPatch }
}

function firePointer(target: Element, type: string, clientX: number, clientY: number) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY })
  target.dispatchEvent(event)
}

const DISPLAY = { width: 400, height: 240 }
function stubRect(el: HTMLElement, width: number, height: number) {
  el.getBoundingClientRect = () =>
    ({
      width,
      height,
      top: 0,
      left: 0,
      right: width,
      bottom: height,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect
}

describe('WatermarkOverlay', () => {
  it('renders nothing when the text is empty or blank', () => {
    for (const text of ['', '   ']) {
      const { container } = render(() => (
        <div>
          <WatermarkOverlay
            watermark={{ ...DEFAULT_WATERMARK, text }}
            onPatch={() => {}}
          />
        </div>
      ))
      expect(container.querySelector('.cursor-move')).toBeNull()
    }
  })

  it('positions the dashed box by normalized coordinates', () => {
    const wm: WatermarkState = { ...DEFAULT_WATERMARK, text: 'KOPIA', x: 0.25, y: 0.5, w: 0.4, h: 0.25 }
    const { container } = setup(wm)
    const box = container.querySelector('.cursor-move') as HTMLElement
    expect(box.style.left).toBe('25%')
    expect(box.style.top).toBe('50%')
    expect(box.style.width).toBe('40%')
    expect(box.style.height).toBe('25%')
  })

  it('moves the box with pointer drag normalized by displayed size', () => {
    const wm: WatermarkState = { ...DEFAULT_WATERMARK, text: 'KOPIA', x: 0.2, y: 0.2, w: 0.4, h: 0.4 }
    const { root, onPatch } = setup(wm)
    stubRect(root, DISPLAY.width, DISPLAY.height)
    const box = root.querySelector('.cursor-move') as HTMLElement

    firePointer(box, 'pointerdown', 100, 50)
    // +40px right on a 400px-wide display → +0.1 normalized x.
    firePointer(root, 'pointermove', 140, 50)

    expect(onPatch).toHaveBeenCalledTimes(1)
    const patch = onPatch.mock.calls[0][0]
    expect(patch.x).toBeCloseTo(0.3, 6)
    expect(patch.y).toBeCloseTo(0.2, 6)
  })

  it('resizes from the corner handle and clamps to sane bounds', () => {
    const wm: WatermarkState = { ...DEFAULT_WATERMARK, text: 'KOPIA', x: 0.1, y: 0.1, w: 0.4, h: 0.4 }
    const { root, onPatch } = setup(wm)
    stubRect(root, DISPLAY.width, DISPLAY.height)
    const handle = root.querySelector('[style*="cursor: nwse-resize"][style*="bottom: -34px"][style*="right: -34px"]') as HTMLElement

    firePointer(handle, 'pointerdown', 200, 100)
    // +20px wide on a 400px display → +0.05 w; +12px tall on 240 → +0.05 h.
    firePointer(root, 'pointermove', 220, 112)

    expect(onPatch).toHaveBeenCalledTimes(1)
    expect(onPatch.mock.calls[0][0]).toMatchObject({ w: 0.45, h: 0.45 })
  })

  it('clamps a resize below the minimum box size', () => {
    const wm: WatermarkState = { ...DEFAULT_WATERMARK, text: 'KOPIA', x: 0.1, y: 0.1, w: 0.05, h: 0.05 }
    const { root, onPatch } = setup(wm)
    stubRect(root, DISPLAY.width, DISPLAY.height)
    const handle = root.querySelector('[style*="cursor: nwse-resize"][style*="bottom: -34px"][style*="right: -34px"]') as HTMLElement

    firePointer(handle, 'pointerdown', 100, 100)
    firePointer(root, 'pointermove', -10000, -10000)

    const patch = onPatch.mock.calls[0][0]
    expect(patch.w).toBe(0.02)
    expect(patch.h).toBe(0.02)
  })

  // --- Review I6: cumulative deltas against an already-clamped value ---

  it('re-baselines each move so a reversal tracks 1:1 (review I6)', () => {
    const wm: WatermarkState = { ...DEFAULT_WATERMARK, text: 'KOPIA', x: 0.2, y: 0.2, w: 0.4, h: 0.4 }
    const { root, onPatch } = setupReactive(wm)
    stubRect(root, DISPLAY.width, DISPLAY.height)
    const box = root.querySelector('.cursor-move') as HTMLElement

    firePointer(box, 'pointerdown', 100, 50)
    // +40px right → +0.1 normalized.
    firePointer(root, 'pointermove', 140, 50)
    // Reverse −20px: with per-move re-baseline the box tracks the pointer
    // back (0.3 → 0.25). Without it the total delta from pointer-down
    // (+0.05) is re-applied to the already-patched value → 0.35, the
    // "sticks then jumps" offset.
    firePointer(root, 'pointermove', 120, 50)

    expect(onPatch).toHaveBeenCalledTimes(2)
    expect(onPatch.mock.calls[0][0].x).toBeCloseTo(0.3, 6)
    expect(onPatch.mock.calls[1][0].x).toBeCloseTo(0.25, 6)
  })

  it('re-baselines resize moves as well (review I6)', () => {
    const wm: WatermarkState = { ...DEFAULT_WATERMARK, text: 'KOPIA', x: 0.1, y: 0.1, w: 0.4, h: 0.4 }
    const { root, onPatch } = setupReactive(wm)
    stubRect(root, DISPLAY.width, DISPLAY.height)
    const handle = root.querySelector('[style*="cursor: nwse-resize"][style*="bottom: -34px"][style*="right: -34px"]') as HTMLElement

    firePointer(handle, 'pointerdown', 200, 100)
    // +20px wide / +12px tall → w/h 0.45.
    firePointer(root, 'pointermove', 220, 112)
    // Reverse −10px wide / −6px tall → w/h 0.425 with re-baseline.
    firePointer(root, 'pointermove', 210, 106)

    expect(onPatch).toHaveBeenCalledTimes(2)
    expect(onPatch.mock.calls[0][0].w).toBeCloseTo(0.45, 6)
    expect(onPatch.mock.calls[0][0].h).toBeCloseTo(0.45, 6)
    expect(onPatch.mock.calls[1][0].w).toBeCloseTo(0.425, 6)
    expect(onPatch.mock.calls[1][0].h).toBeCloseTo(0.425, 6)
  })

  it('pointer cancel ends the drag like pointer up (review I6)', () => {
    const wm: WatermarkState = { ...DEFAULT_WATERMARK, text: 'KOPIA', x: 0.2, y: 0.2, w: 0.4, h: 0.4 }
    const { root, onPatch } = setup(wm)
    stubRect(root, DISPLAY.width, DISPLAY.height)
    const box = root.querySelector('.cursor-move') as HTMLElement

    firePointer(box, 'pointerdown', 100, 50)
    firePointer(root, 'pointermove', 140, 50)
    // The OS/browser cancels the pointer (e.g. a system gesture): the drag
    // must end, not keep applying deltas to later moves.
    firePointer(root, 'pointercancel', 140, 50)
    firePointer(root, 'pointermove', 300, 300)

    expect(onPatch).toHaveBeenCalledTimes(1)
  })

  it('rotates via the rotate handle', () => {
    const wm: WatermarkState = { ...DEFAULT_WATERMARK, text: 'KOPIA', x: 0.2, y: 0.2, w: 0.4, h: 0.4, rotation: 0 }
    const { root, onPatch } = setup(wm)
    stubRect(root, DISPLAY.width, DISPLAY.height)
    const handle = root.querySelector('[aria-label="Rotate watermark"]') as HTMLElement
    expect(handle).not.toBeNull()

    // Center of box in screen coords: left=0, top=0, width=400, height=240
    // box center = (0.2+0.2)*400=160, (0.2+0.2)*240=96
    firePointer(handle, 'pointerdown', 160, 40) // directly above center (angle -90deg)
    firePointer(root, 'pointermove', 216, 96)  // to the right of center (angle 0deg)

    expect(onPatch).toHaveBeenCalled()
    const patch = onPatch.mock.calls[0][0]
    expect(typeof patch.rotation).toBe('number')
    // From -90 to 0 => +90 degrees
    expect(patch.rotation).toBeCloseTo(90, 0)
  })

  it('clamps a move that would push the box outside the canvas', () => {
    const wm: WatermarkState = { ...DEFAULT_WATERMARK, text: 'KOPIA', x: 0.5, y: 0.5, w: 0.4, h: 0.4 }
    const { root, onPatch } = setup(wm)
    stubRect(root, DISPLAY.width, DISPLAY.height)
    const box = root.querySelector('.cursor-move') as HTMLElement

    firePointer(box, 'pointerdown', 0, 0)
    firePointer(root, 'pointermove', 10000, 10000)

    const patch = onPatch.mock.calls[0][0]
    expect(patch.x).toBe(1 - 0.4)
    expect(patch.y).toBe(1 - 0.4)
  })
})