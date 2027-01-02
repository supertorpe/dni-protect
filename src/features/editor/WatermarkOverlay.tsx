import { createSignal } from 'solid-js'
import type { WatermarkState } from '../../models/types'
import { MIN_BAR_SIZE, WATERMARK_COLOR } from '../../models/constants'

interface WatermarkOverlayProps {
  watermark: WatermarkState
  onPatch: (patch: Partial<WatermarkState>) => void
}

type ResizeHandle = 'tl' | 't' | 'tr' | 'r' | 'br' | 'b' | 'bl' | 'l'

type DragState =
  | { mode: 'move'; startX: number; startY: number; startRect: { width: number; height: number } }
  | {
      mode: 'resize'
      handle: ResizeHandle
      startX: number
      startY: number
      startRect: { width: number; height: number }
      startBox: { x: number; y: number; w: number; h: number }
      rotation: number
    }
  | { mode: 'rotate'; centerX: number; centerY: number; startRotation: number; startAngle: number }
  | null

// Handles are offset outward from the box edge so they don't cover small
// watermark boxes and don't block dragging the box itself.
const HANDLE_OFFSET = '-34px'
const HANDLE_MARGIN = '-22px'
const HANDLES: { id: ResizeHandle; cursor: string; style: Record<string, string> }[] = [
  { id: 'tl', cursor: 'nwse-resize', style: { top: HANDLE_OFFSET, left: HANDLE_OFFSET } },
  { id: 't', cursor: 'ns-resize', style: { top: HANDLE_OFFSET, left: '50%', margin: `0 0 0 ${HANDLE_MARGIN}` } },
  { id: 'tr', cursor: 'nesw-resize', style: { top: HANDLE_OFFSET, right: HANDLE_OFFSET } },
  { id: 'r', cursor: 'ew-resize', style: { top: '50%', right: HANDLE_OFFSET, margin: `${HANDLE_MARGIN} 0 0 0` } },
  { id: 'br', cursor: 'nwse-resize', style: { bottom: HANDLE_OFFSET, right: HANDLE_OFFSET } },
  { id: 'b', cursor: 'ns-resize', style: { bottom: HANDLE_OFFSET, left: '50%', margin: `0 0 0 ${HANDLE_MARGIN}` } },
  { id: 'bl', cursor: 'nesw-resize', style: { bottom: HANDLE_OFFSET, left: HANDLE_OFFSET } },
  { id: 'l', cursor: 'ew-resize', style: { top: '50%', left: HANDLE_OFFSET, margin: `${HANDLE_MARGIN} 0 0 0` } },
]

function rotateDelta(dx: number, dy: number, degrees: number): { dx: number; dy: number } {
  const rad = (-degrees * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  return { dx: dx * cos - dy * sin, dy: dx * sin + dy * cos }
}

function clampResize(
  handle: ResizeHandle,
  start: { x: number; y: number; w: number; h: number },
  ldx: number,
  ldy: number,
): { x: number; y: number; w: number; h: number } {
  let { x, y, w, h } = start
  const affectsL = handle.includes('l')
  const affectsR = handle.includes('r')
  const affectsT = handle === 't' || handle === 'tl' || handle === 'tr'
  const affectsB = handle === 'b' || handle === 'bl' || handle === 'br'

  if (affectsR) w = start.w + ldx
  if (affectsL) {
    w = start.w - ldx
    x = start.x + ldx
  }
  if (affectsB) h = start.h + ldy
  if (affectsT) {
    h = start.h - ldy
    y = start.y + ldy
  }

  // Enforce min size while keeping the opposite edge fixed.
  if (w < MIN_BAR_SIZE) {
    if (affectsL) x = start.x + start.w - MIN_BAR_SIZE
    w = MIN_BAR_SIZE
  }
  if (h < MIN_BAR_SIZE) {
    if (affectsT) y = start.y + start.h - MIN_BAR_SIZE
    h = MIN_BAR_SIZE
  }

  // Clamp to canvas bounds.
  if (x < 0) {
    if (affectsL) w = w + x
    x = 0
  }
  if (y < 0) {
    if (affectsT) h = h + y
    y = 0
  }
  if (x + w > 1) {
    if (affectsR) w = 1 - x
    else x = 1 - w
  }
  if (y + h > 1) {
    if (affectsB) h = 1 - y
    else y = 1 - h
  }

  // Final min-size guard after bounds.
  w = Math.max(MIN_BAR_SIZE, w)
  h = Math.max(MIN_BAR_SIZE, h)
  if (x + w > 1) x = 1 - w
  if (y + h > 1) y = 1 - h

  return { x, y, w, h }
}

export function WatermarkOverlay(props: WatermarkOverlayProps) {
  const [drag, setDrag] = createSignal<DragState>(null)

  const text = () => props.watermark.text.trim()
  const x = () => props.watermark.x * 100
  const y = () => props.watermark.y * 100
  const w = () => props.watermark.w * 100
  const h = () => props.watermark.h * 100
  const rotation = () => props.watermark.rotation || 0

  function getRootRect(target: HTMLElement): { width: number; height: number; left: number; top: number } {
    const root = target.closest('.absolute.inset-0') as HTMLElement | null
    const r = root?.getBoundingClientRect()
    return {
      width: r && r.width > 0 ? r.width : 1,
      height: r && r.height > 0 ? r.height : 1,
      left: r?.left ?? 0,
      top: r?.top ?? 0,
    }
  }

  function beginMove(e: PointerEvent) {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const target = e.currentTarget as HTMLElement
    try {
      target.setPointerCapture?.(e.pointerId)
    } catch {
      // Inactive pointers (jsdom, synthetic events) reject capture.
    }
    const rootRect = getRootRect(target)
    setDrag({ mode: 'move', startX: e.clientX, startY: e.clientY, startRect: rootRect })
  }

  function beginResize(e: PointerEvent, handle: ResizeHandle) {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const target = e.currentTarget as HTMLElement
    try {
      target.setPointerCapture?.(e.pointerId)
    } catch {
      // Inactive pointers (jsdom, synthetic events) reject capture.
    }
    const rootRect = getRootRect(target)
    setDrag({
      mode: 'resize',
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startRect: rootRect,
      startBox: { x: props.watermark.x, y: props.watermark.y, w: props.watermark.w, h: props.watermark.h },
      rotation: props.watermark.rotation || 0,
    })
  }

  function beginRotate(e: PointerEvent) {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const target = e.currentTarget as HTMLElement
    try {
      target.setPointerCapture?.(e.pointerId)
    } catch {
      // Inactive pointers (jsdom, synthetic events) reject capture.
    }
    const rootRect = getRootRect(target)
    const cx = rootRect.left + (props.watermark.x + props.watermark.w / 2) * rootRect.width
    const cy = rootRect.top + (props.watermark.y + props.watermark.h / 2) * rootRect.height
    const startAngle = (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI
    setDrag({ mode: 'rotate', centerX: cx, centerY: cy, startRotation: props.watermark.rotation || 0, startAngle })
  }

  function onPointerMove(e: PointerEvent) {
    const d = drag()
    if (!d) return
    e.preventDefault()

    if (d.mode === 'move') {
      const deltaX = (e.clientX - d.startX) / d.startRect.width
      const deltaY = (e.clientY - d.startY) / d.startRect.height
      const newX = Math.max(0, Math.min(1 - props.watermark.w, props.watermark.x + deltaX))
      const newY = Math.max(0, Math.min(1 - props.watermark.h, props.watermark.y + deltaY))
      props.onPatch({ x: newX, y: newY })
      setDrag({ ...d, startX: e.clientX, startY: e.clientY })
      return
    }

    if (d.mode === 'resize') {
      const dx = (e.clientX - d.startX) / d.startRect.width
      const dy = (e.clientY - d.startY) / d.startRect.height
      const local = rotateDelta(dx, dy, d.rotation)
      let next = clampResize(d.handle, d.startBox, local.dx, local.dy)

      // When rotated, keep the opposite anchor fixed in world space so the
      // box doesn't "drift" around its center while resizing.
      if (d.rotation !== 0) {
        const rot = (d.rotation * Math.PI) / 180
        const cos = Math.cos(rot)
        const sin = Math.sin(rot)
        const anchorSign = (h: ResizeHandle) => ({
          ax: h.includes('l') ? 1 : h.includes('r') ? -1 : 0, // opposite side stays fixed
          ay: h === 't' || h === 'tl' || h === 'tr' ? 1 : h === 'b' || h === 'bl' || h === 'br' ? -1 : 0,
        })
        const { ax, ay } = anchorSign(d.handle)
        const startCx = d.startBox.x + d.startBox.w / 2
        const startCy = d.startBox.y + d.startBox.h / 2
        // Anchor in local (unrotated) coords relative to center, for start and new box.
        const startOffX = (ax * d.startBox.w) / 2
        const startOffY = (ay * d.startBox.h) / 2
        const worldAnchorX = startCx + startOffX * cos - startOffY * sin
        const worldAnchorY = startCy + startOffX * sin + startOffY * cos

        const newOffX = (ax * next.w) / 2
        const newOffY = (ay * next.h) / 2
        const newCx = worldAnchorX - (newOffX * cos - newOffY * sin)
        const newCy = worldAnchorY - (newOffX * sin + newOffY * cos)
        next = { ...next, x: newCx - next.w / 2, y: newCy - next.h / 2 }

        // Re-clamp to bounds after anchor correction.
        if (next.x < 0) next.x = 0
        if (next.y < 0) next.y = 0
        if (next.x + next.w > 1) next.x = 1 - next.w
        if (next.y + next.h > 1) next.y = 1 - next.h
      }

      props.onPatch(next)
      return
    }

    if (d.mode === 'rotate') {
      const angle = (Math.atan2(e.clientY - d.centerY, e.clientX - d.centerX) * 180) / Math.PI
      let next = d.startRotation + (angle - d.startAngle)
      // Normalize to [-180, 180] for readability.
      while (next > 180) next -= 360
      while (next < -180) next += 360
      props.onPatch({ rotation: next })
    }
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
          transform: `rotate(${rotation()}deg)`,
          'transform-origin': 'center center',
          'touch-action': 'none',
        }}
        onPointerDown={beginMove}
        aria-label="Watermark area (drag to move)"
      >
        {/* Resize handles (8) */}
        {HANDLES.map((h) => (
          <div
            class="absolute flex items-center justify-center pointer-events-auto"
            style={{
              width: '44px',
              height: '44px',
              ...h.style,
              cursor: h.cursor,
              'touch-action': 'none',
            }}
            onPointerDown={(e) => beginResize(e, h.id)}
            aria-hidden="true"
          >
            <span class="block h-3 w-3 rounded-full bg-white shadow border border-gray-300" />
          </div>
        ))}

        {/* Rotate handle (offset above top resize handle) */}
        <div
          class="absolute left-1/2 flex flex-col items-center pointer-events-auto"
          style={{ top: '-76px', transform: 'translateX(-50%)', 'touch-action': 'none', width: '44px', height: '44px' }}
          onPointerDown={beginRotate}
          aria-label="Rotate watermark"
        >
          <span class="block h-3.5 w-3.5 rounded-full bg-white shadow border border-gray-300 cursor-grab" />
          <span class="block w-px h-6" style={{ 'background-color': WATERMARK_COLOR }} />
        </div>
      </div>
    </div>
  )
}
