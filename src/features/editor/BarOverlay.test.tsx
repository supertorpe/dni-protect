import { describe, expect, it, vi } from 'vitest'
import { render } from '@solidjs/testing-library'
import { BarOverlay } from './BarOverlay'
import type { RedactionBar } from '../../models/types'

function makeBar(overrides: Partial<RedactionBar> = {}): RedactionBar {
  return {
    id: 'bar-1',
    side: 'front',
    x: 0.3,
    y: 0.4,
    w: 0.2,
    h: 0.1,
    source: 'manual',
    ...overrides,
  }
}

/**
 * jsdom has no PointerEvent constructor; Solid listens by event type string,
 * so a MouseEvent carrying the pointer event's type name drives the handlers
 * (pointerType is undefined → the mouse-button guard does not fire).
 */
function firePointer(target: Element, type: string, clientX: number, clientY: number) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY })
  target.dispatchEvent(event)
}

function setup(
  bars: RedactionBar[] = [makeBar()],
  canvasSize: { width: number; height: number } = { width: 500, height: 300 },
) {
  const onBarMove = vi.fn()
  const onBarRemove = vi.fn()
  const { container } = render(() => (
    <div class="absolute inset-0" style={{ position: 'relative', width: '500px', height: '300px' }}>
      <BarOverlay
        bars={bars}
        canvasSize={canvasSize}
        onBarMove={onBarMove}
        onBarRemove={onBarRemove}
      />
    </div>
  ))
  return {
    container,
    bars: () => [...container.querySelectorAll('.cursor-move')],
    onBarMove,
    onBarRemove,
    /** Presses a bar body at its centre; returns the bar element. */
    pressBar(barEl: Element, x = 250, y = 150) {
      firePointer(barEl, 'pointerdown', x, y)
      return barEl
    },
  }
}

/** Presses a bar and travels past the drag threshold, then releases. */
function dragBar(barEl: Element, dx = 40, dy = 30) {
  const root = barEl.closest('.cursor-move') ?? barEl
  firePointer(root, 'pointerdown', 250, 150)
  firePointer(root, 'pointermove', 250 + dx, 150 + dy)
  firePointer(root, 'pointerup', 250 + dx, 150 + dy)
}

describe('BarOverlay', () => {
  it('renders bars with color and position', () => {
    const { bars } = setup()
    const bar = bars()[0] as HTMLElement
    // REDACTION_COLOR = #6b7280 (jsdom normalizes hex to rgb()).
    expect(bar.style.backgroundColor).toBe('rgb(107, 114, 128)')
    expect(bar.style.left).toBe('30%')
    expect(bar.style.top).toBe('40%')
    expect(bar.style.width).toBe('20%')
    expect(bar.style.height).toBe('10%')
    // Touch drags must never scroll/zoom the page.
    expect(bar.style.touchAction).toBe('none')
  })

  it('reports movement in normalized coords (display size = 200x120)', () => {
    const { bars, onBarMove } = setup([makeBar()], { width: 200, height: 120 })
    dragBar(bars()[0], 10, 6)
    expect(onBarMove).toHaveBeenCalledTimes(1)
    expect(onBarMove).toHaveBeenCalledWith('bar-1', {
      x: 0.35,
      y: 0.45,
      w: 0.2,
      h: 0.1,
    })
  })

  it('clamps movement to the canvas bounds (display 500x300)', () => {
    // 480px / 500 = 0.96 → y would clamp from 0.4 to 0.9 max; bar.h = 0.1 → max y = 0.9
    const { bars, onBarMove } = setup()
    dragBar(bars()[0], 0, 480)
    expect(onBarMove).toHaveBeenCalledWith('bar-1', {
      x: 0.3,
      y: 0.9,
      w: 0.2,
      h: 0.1,
    })
  })

  it('renders two bars and moves only the dragged one', () => {
    const twoBars = [makeBar({ id: 'bar-1' }), makeBar({ id: 'bar-2', x: 0.1, y: 0.1 })]
    const { bars: rendered, onBarMove } = setup(twoBars)
    expect(rendered()).toHaveLength(2)
    // Select bar-2 first (a plain tap), then drag it.
    firePointer(rendered()[1], 'pointerdown', 250, 150)
    firePointer(rendered()[1], 'pointerup', 250, 150)
    firePointer(rendered()[1], 'pointerdown', 250, 150)
    firePointer(rendered()[1], 'pointermove', 250 + 10, 150 + 10)
    firePointer(rendered()[1], 'pointerup', 250 + 10, 150 + 10)
    expect(onBarMove).toHaveBeenCalledTimes(1)
    const [id, rect] = onBarMove.mock.calls[0]
    expect(id).toBe('bar-2')
    expect(rect.x).toBeCloseTo(0.12, 6) // 0.1 + 10/500
    expect(rect.y).toBeCloseTo(0.1 + 10 / 300, 6)
    expect(rect.w).toBe(0.2)
    expect(rect.h).toBe(0.1)
  })

  it('shows 8 resize handles only on the selected bar', () => {
    const twoBars = [makeBar({ id: 'bar-1' }), makeBar({ id: 'bar-2', x: 0.1, y: 0.1 })]
    const { bars: rendered } = setup(twoBars)
    const [bar1, bar2] = rendered()
    expect(bar1.querySelectorAll('[aria-hidden="true"]').length).toBe(0)
    firePointer(bar1, 'pointerdown', 250, 150)
    // 8 handles on selected bar.
    expect(bar1.querySelectorAll('[aria-hidden="true"]').length).toBe(8)
    expect(bar2.querySelectorAll('[aria-hidden="true"]').length).toBe(0)
  })

  it('resize handle drags w/h (bottom-right corner, display 500x300)', () => {
    const { bars, onBarMove } = setup()
    const barEl = bars()[0]
    firePointer(barEl, 'pointerdown', 250, 150) // select → handles appear
    const handle = barEl.querySelector('[style*="cursor: nwse-resize"][style*="bottom: -34px"][style*="right: -34px"]') as HTMLElement
    expect(handle).not.toBeNull()
    // Drag the corner down-right: +100px / 500 = +0.2 w; +60px / 300 = +0.2 h
    firePointer(handle, 'pointerdown', 450, 250)
    firePointer(handle, 'pointermove', 450 + 100, 250 + 60)
    firePointer(handle, 'pointerup', 450 + 100, 250 + 60)
    expect(onBarMove).toHaveBeenCalledTimes(1)
    const [id, rect] = onBarMove.mock.calls[0]
    expect(id).toBe('bar-1')
    expect(rect.x).toBe(0.3)
    expect(rect.y).toBe(0.4)
    expect(rect.w).toBeCloseTo(0.4, 6)
    expect(rect.h).toBeCloseTo(0.3, 6)
  })

  it('resize from top-left adjusts x/y/w/h', () => {
    const { bars, onBarMove } = setup()
    const barEl = bars()[0]
    firePointer(barEl, 'pointerdown', 250, 150) // select
    const handle = barEl.querySelector('[style*="cursor: nwse-resize"][style*="top: -34px"][style*="left: -34px"]') as HTMLElement
    expect(handle).not.toBeNull()
    // Drag top-left inward by +50px x / +30px y => x increases, w decreases
    firePointer(handle, 'pointerdown', 200, 120)
    firePointer(handle, 'pointermove', 250, 150)
    const [, rect] = onBarMove.mock.calls[0]
    expect(rect.x).toBeCloseTo(0.4, 6)
    expect(rect.w).toBeCloseTo(0.1, 6)
    // h went from 0.1 down by 0.1 => 0.0, clamped to MIN_BAR_SIZE 0.02 and
    // y adjusted to keep the bottom edge fixed.
    expect(rect.h).toBe(0.02)
    expect(rect.y).toBeCloseTo(0.48, 6)
  })

  it('enforces minimum resize size', () => {
    const { bars, onBarMove } = setup([makeBar({ x: 0.2, y: 0.2, w: 0.3, h: 0.2 })])
    const barEl = bars()[0]
    firePointer(barEl, 'pointerdown', 250, 150) // select
    const handle = barEl.querySelector('[style*="cursor: nwse-resize"][style*="bottom: -34px"][style*="right: -34px"]') as HTMLElement
    // Drag the corner far up-left: w and h clamp to 0.02
    firePointer(handle, 'pointerdown', 350, 200)
    firePointer(handle, 'pointermove', 100, 50)
    firePointer(handle, 'pointerup', 100, 50)
    expect(onBarMove).toHaveBeenCalledWith('bar-1', {
      x: 0.2,
      y: 0.2,
      w: 0.02,
      h: 0.02,
    })
  })

  it('no handles on unselected bars; a tap selects and never moves', () => {
    const { bars, onBarMove } = setup()
    const barEl = bars()[0]
    // Nothing shows before the first tap.
    expect(barEl.querySelectorAll('[aria-hidden="true"]').length).toBe(0)
    // A tap (press + release without travel) selects but never nudges.
    firePointer(barEl, 'pointerdown', 250, 150)
    firePointer(barEl, 'pointermove', 251, 151) // 1.4px < 4px threshold
    firePointer(barEl, 'pointerup', 251, 151)
    expect(onBarMove).not.toHaveBeenCalled()
    // …and now the handles exist.
    expect(barEl.querySelectorAll('[aria-hidden="true"]').length).toBe(8)
  })

  it('a sub-threshold move does not drag; past it, the full delta applies', () => {
    const { bars, onBarMove } = setup()
    const barEl = bars()[0]
    // 3px travel stays below the threshold.
    firePointer(barEl, 'pointerdown', 250, 150)
    firePointer(barEl, 'pointermove', 253, 150)
    firePointer(barEl, 'pointerup', 253, 150)
    expect(onBarMove).not.toHaveBeenCalled()
    // Past it, the bar tracks the finger from the pointer-down point: one
    // armed move applies the FULL delta (10px = 0.02 normalized).
    firePointer(barEl, 'pointerdown', 250, 150)
    firePointer(barEl, 'pointermove', 253, 150) // still below
    firePointer(barEl, 'pointermove', 260, 150) // 10px total → armed
    firePointer(barEl, 'pointerup', 260, 150)
    expect(onBarMove).toHaveBeenCalledTimes(1)
    expect(onBarMove).toHaveBeenCalledWith('bar-1', {
      x: 0.32,
      y: 0.4,
      w: 0.2,
      h: 0.1,
    })
  })

  it('selecting another bar moves the selection; empty canvas deselects', () => {
    const twoBars = [makeBar({ id: 'bar-1' }), makeBar({ id: 'bar-2', x: 0.6, y: 0.6 })]
    const { bars: rendered } = setup(twoBars)
    const [bar1, bar2] = rendered()
    firePointer(bar1, 'pointerdown', 250, 150) // select bar-1
    firePointer(bar1, 'pointerup', 250, 150)
    expect(bar1.querySelectorAll('[aria-hidden="true"]').length).toBe(8)
    firePointer(bar2, 'pointerdown', 300, 180) // select bar-2
    firePointer(bar2, 'pointerup', 300, 180)
    expect(bar1.querySelectorAll('[aria-hidden="true"]').length).toBe(0)
    expect(bar2.querySelectorAll('[aria-hidden="true"]').length).toBe(8)
    // Press on the stage background (the overlay root itself) deselects.
    const overlay = bar1.parentElement! // BarOverlay's root div
    firePointer(overlay, 'pointerdown', 10, 10)
    expect(bar2.querySelectorAll('[aria-hidden="true"]').length).toBe(0)
  })
})
