import { For, Show, createEffect, createSignal, onCleanup } from 'solid-js'
import type { RedactionBar } from '../../models/types'
import { MIN_BAR_SIZE, REDACTION_COLOR } from '../../models/constants'

interface BarOverlayProps {
  bars: RedactionBar[]
  canvasSize: { width: number; height: number }
  onBarMove: (id: string, rect: { x: number; y: number; w: number; h: number }) => void
  onBarRemove: (id: string) => void
  /** Controlled selection (owned by ObfuscateStep). When omitted, selection is internal. */
  selectedId?: string | null
  onSelect?: (id: string | null) => void
}

// Minimum bar size is MIN_BAR_SIZE (models/constants.ts).
// Pointer travel (px) before a press becomes a move-drag: a tap must only
// select the bar, never nudge it.
const DRAG_THRESHOLD = 4

type ResizeHandle = 'tl' | 't' | 'tr' | 'r' | 'br' | 'b' | 'bl' | 'l'

// Handles are offset outward from the bar edge so they don't cover small bars.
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

function clampResize(
  handle: ResizeHandle,
  start: { x: number; y: number; w: number; h: number },
  dx: number,
  dy: number,
): { x: number; y: number; w: number; h: number } {
  let { x, y, w, h } = start
  const affectsL = handle.includes('l')
  const affectsR = handle.includes('r')
  const affectsT = handle === 't' || handle === 'tl' || handle === 'tr'
  const affectsB = handle === 'b' || handle === 'bl' || handle === 'br'

  if (affectsR) w = start.w + dx
  if (affectsL) { w = start.w - dx; x = start.x + dx }
  if (affectsB) h = start.h + dy
  if (affectsT) { h = start.h - dy; y = start.y + dy }

  if (w < MIN_BAR_SIZE) { if (affectsL) x = start.x + start.w - MIN_BAR_SIZE; w = MIN_BAR_SIZE }
  if (h < MIN_BAR_SIZE) { if (affectsT) y = start.y + start.h - MIN_BAR_SIZE; h = MIN_BAR_SIZE }

  if (x < 0) { if (affectsL) w = w + x; x = 0 }
  if (y < 0) { if (affectsT) h = h + y; y = 0 }
  if (x + w > 1) { if (affectsR) w = 1 - x; else x = 1 - w }
  if (y + h > 1) { if (affectsB) h = 1 - y; else y = 1 - h }

  w = Math.max(MIN_BAR_SIZE, w)
  h = Math.max(MIN_BAR_SIZE, h)
  if (x + w > 1) x = 1 - w
  if (y + h > 1) y = 1 - h
  return { x, y, w, h }
}

type DragState =
  | { mode: 'move'; id: string; startX: number; startY: number; startRect: { width: number; height: number }; armed: boolean }
  | { mode: 'resize'; id: string; handle: ResizeHandle; startX: number; startY: number; startRect: { width: number; height: number }; startBox: { x: number; y: number; w: number; h: number } }
  | null

export function BarOverlay(props: BarOverlayProps) {
  const [drag, setDrag] = createSignal<DragState>(null)
  // Selection model: only the SELECTED bar is draggable and shows its
  // resize handles. Controls exist on one bar at a time and never
  // compete with a neighbouring bar's hit zones.
  const [internalSelectedId, setInternalSelectedId] = createSignal<string | null>(null)
  const selectedId = () => (props.selectedId !== undefined ? props.selectedId : internalSelectedId())
  const setSelectedId = (id: string | null) => {
    if (props.onSelect) props.onSelect(id)
    if (props.selectedId === undefined) setInternalSelectedId(id)
  }

  // A selection pointing at a removed/replaced bar (reset, delete) clears.
  createEffect(() => {
    const id = selectedId()
    if (id !== null && !props.bars.some((b) => b.id === id)) setSelectedId(null)
  })

  // Escape deselects. The listener only lives while a selection exists, and
  // the press is consumed (preventDefault) so the native <dialog> cancel —
  // the wizard's close-confirm — does not also fire (same mechanism the
  // step-4 menus and ConfirmDialog use).
  createEffect(() => {
    if (selectedId() === null) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        setSelectedId(null)
      }
    }
    document.addEventListener('keydown', onKey)
    onCleanup(() => document.removeEventListener('keydown', onKey))
  })

  // Pointer Events (not mouse events): one code path covers mouse, touch and
  // pen — the app is mobile-first, and mouse-only dragging makes bars
  // unmovable on phones. Pointer capture keeps the drag alive when the
  // pointer leaves the bar or the overlay.
  function beginDrag(e: PointerEvent, bar: RedactionBar, mode: 'move' | 'resize', handle?: ResizeHandle) {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    setSelectedId(bar.id)
    const target = e.currentTarget as HTMLElement
    try {
      target.setPointerCapture?.(e.pointerId)
    } catch {
      // Some environments (jsdom, synthetic events) reject capture for
      // inactive pointers. Capture keeps the drag alive outside the element;
      // without it the drag still works while the pointer stays on it.
    }
    // Drag deltas are pointer pixels, so they must be normalized by the
    // overlay's DISPLAYED size — the crop's pixel size would move content at
    // the wrong rate whenever the canvas is scaled to fit the viewport
    // (spec §7.3). jsdom reports zero rects; fall back to the crop size there.
    const rootRect = (target.closest('.absolute.inset-0') as HTMLElement | null)?.getBoundingClientRect()
    const startRect = {
      width: rootRect && rootRect.width > 0 ? rootRect.width : props.canvasSize.width,
      height: rootRect && rootRect.height > 0 ? rootRect.height : props.canvasSize.height,
    }
    // A move press is "armed" only after the pointer travels past the
    // threshold (a tap selects, it does not move). Resize handles are
    // explicit controls — they drag immediately.
    if (mode === 'resize' && handle) {
      setDrag({
        mode: 'resize',
        id: bar.id,
        handle,
        startX: e.clientX,
        startY: e.clientY,
        startRect,
        startBox: { x: bar.x, y: bar.y, w: bar.w, h: bar.h },
      })
    } else {
      setDrag({
        mode: 'move',
        id: bar.id,
        startX: e.clientX,
        startY: e.clientY,
        startRect,
        armed: false,
      })
    }
  }

  function handlePointerMove(e: PointerEvent) {
    const d = drag()
    if (!d) return
    const bar = props.bars.find((b) => b.id === d.id)
    if (!bar) return

    if (d.mode === 'move') {
      // Tap-vs-drag threshold: below it a move press has not committed to a
      // drag, so a selection tap never nudges the bar.
      if (!d.armed) {
        const dist = Math.hypot(e.clientX - d.startX, e.clientY - d.startY)
        if (dist < DRAG_THRESHOLD) return
      }

      // Delta in normalized coordinates, measured from the pointer-DOWN point
      // so the bar tracks the finger exactly on the first armed move.
      const deltaX = (e.clientX - d.startX) / d.startRect.width
      const deltaY = (e.clientY - d.startY) / d.startRect.height

      props.onBarMove(d.id, {
        x: Math.max(0, Math.min(1 - bar.w, bar.x + deltaX)),
        y: Math.max(0, Math.min(1 - bar.h, bar.y + deltaY)),
        w: bar.w,
        h: bar.h,
      })

      // Re-baseline per move (BarOverlay pattern, review I6): each patch lands
      // on an already-patched (possibly clamped) value, so accumulating the
      // delta from pointer-down would re-apply the clamped-away amount and
      // offset the box from the pointer ("sticks then jumps" on reversal).
      setDrag({ ...d, armed: true, startX: e.clientX, startY: e.clientY })
      return
    }

    // Resize: absolute delta from startBox (no re-baseline needed).
    const dx = (e.clientX - d.startX) / d.startRect.width
    const dy = (e.clientY - d.startY) / d.startRect.height
    props.onBarMove(d.id, clampResize(d.handle, d.startBox, dx, dy))
  }

  function endDrag() {
    setDrag(null)
  }

  return (
    <div
      class="absolute inset-0"
      onPointerDown={(e) => {
        // Tap on empty canvas deselects. Bar, chip and handle handlers all
        // stop propagation, so only background presses reach here.
        if (e.target === e.currentTarget) setSelectedId(null)
      }}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <For each={props.bars}>
        {(bar) => (
          <div
            class="absolute opacity-100 pointer-events-auto cursor-move"
            classList={{
              'z-10 outline-2 outline-offset-2 outline-blue-500': selectedId() === bar.id,
            }}
            style={{
              'background-color': REDACTION_COLOR,
              left: `${bar.x * 100}%`,
              top: `${bar.y * 100}%`,
              width: `${bar.w * 100}%`,
              height: `${bar.h * 100}%`,
              // Stop the page from scrolling/zooming while a bar is dragged.
              'touch-action': 'none',
            }}
            onPointerDown={(e) => beginDrag(e, bar, 'move')}
          >
            <Show when={selectedId() === bar.id}>
              {/* Resize handles (8): 44px touch targets with visible dots. */}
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
                  onPointerDown={(e) => beginDrag(e, bar, 'resize', h.id)}
                  aria-hidden="true"
                >
                  <span class="block h-3 w-3 rounded-full bg-white shadow border border-gray-300" />
                </div>
              ))}
            </Show>
          </div>
        )}
      </For>
    </div>
  )
}