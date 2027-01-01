import { createSignal } from 'solid-js'
import type { WatermarkState } from '../../models/types'
import { MIN_BAR_SIZE, WATERMARK_COLOR } from '../../models/constants'

interface WatermarkOverlayProps {
  watermark: WatermarkState
  onPatch: (patch: Partial<WatermarkState>) => void
}

type DragState =
  | { mode: 'move'; startX: number; startY: number; startRect: { width: number; height: number } }
  | { mode: 'resize'; startX: number; startY: number; startRect: { width: number; height: number } }
  | null

// Minimum box size is MIN_BAR_SIZE (models/constants.ts).

export function WatermarkOverlay(props: WatermarkOverlayProps) {
  const [drag, setDrag] = createSignal<DragState>(null)

  const text = () => props.watermark.text.trim()
  const x = () => props.watermark.x * 100
  const y = () => props.watermark.y * 100
  const w = () => props.watermark.w * 100
  const h = () => props.watermark.h * 100

  function beginDrag(e: PointerEvent, mode: 'move' | 'resize') {
    // Ignore right/middle mouse buttons; keep touch and pen.
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const target = e.currentTarget as HTMLElement
    try {
      target.setPointerCapture?.(e.pointerId)
    } catch {
      // Inactive pointers (jsdom, synthetic events) reject capture.
    }
    // Normalize deltas by the DISPLAYED size, never the crop's pixel size —
    // the overlay stretches with the canvas, so the rect is the true scale.
    const root = target.closest('.absolute.inset-0') as HTMLElement | null
    const rootRect = root?.getBoundingClientRect()
    const startRect = {
      width: rootRect && rootRect.width > 0 ? rootRect.width : 1,
      height: rootRect && rootRect.height > 0 ? rootRect.height : 1,
    }
    setDrag({ mode, startX: e.clientX, startY: e.clientY, startRect })
  }

  function onPointerMove(e: PointerEvent) {
    const d = drag()
    if (!d) return
    e.preventDefault()

    // Delta in normalized coordinates.
    const deltaX = (e.clientX - d.startX) / d.startRect.width
    const deltaY = (e.clientY - d.startY) / d.startRect.height

    if (d.mode === 'move') {
      let newX = Math.max(0, Math.min(1 - props.watermark.w, props.watermark.x + deltaX))
      let newY = Math.max(0, Math.min(1 - props.watermark.h, props.watermark.y + deltaY))
      props.onPatch({ x: newX, y: newY })
    } else if (d.mode === 'resize') {
      // Keep the min size and stay within the canvas bounds.
      const newW = Math.max(MIN_BAR_SIZE, Math.min(1 - props.watermark.x, props.watermark.w + deltaX))
      const newH = Math.max(MIN_BAR_SIZE, Math.min(1 - props.watermark.y, props.watermark.h + deltaY))
      props.onPatch({ w: newW, h: newH })
    }

    // Re-baseline per move (BarOverlay pattern, review I6): each patch lands
    // on an already-patched (possibly clamped) value, so accumulating the
    // delta from pointer-down would re-apply the clamped-away amount and
    // offset the box from the pointer ("sticks then jumps" on reversal).
    setDrag({ ...d, startX: e.clientX, startY: e.clientY })
  }

  function endDrag() {
    setDrag(null)
  }

  if (!text()) return null

  return (
    <div
      class="absolute inset-0 pointer-events-none"
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <div
        class="absolute cursor-move pointer-events-auto border-2 border-dashed bg-transparent"
        style={{
          left: `${x()}%`,
          top: `${y()}%`,
          width: `${w()}%`,
          height: `${h()}%`,
          'border-color': WATERMARK_COLOR,
          // Dragging the box (or its resize handle — touch-action applies
          // through descendants) must never scroll/zoom the page.
          'touch-action': 'none',
        }}
        onPointerDown={(e) => beginDrag(e, 'move')}
        aria-label="Watermark area (drag to move)"
      >
        {/* 44px hit target for touch/motor accessibility (plan Task 9). */}
        <div class="absolute bottom-0 right-0 w-11 h-11 cursor-nwse-resize pointer-events-auto"
          onPointerDown={(e) => beginDrag(e, 'resize')}
          aria-label="Resize watermark area"
        />
      </div>
    </div>
  )
}