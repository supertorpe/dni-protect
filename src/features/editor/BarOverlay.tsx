import { For, Show, createEffect, createSignal, onCleanup } from 'solid-js'
import type { RedactionBar } from '../../models/types'
import { MIN_BAR_SIZE, REDACTION_COLOR } from '../../models/constants'
import { useT } from '../../i18n'

interface BarOverlayProps {
  bars: RedactionBar[]
  canvasSize: { width: number; height: number }
  onBarMove: (id: string, rect: { x: number; y: number; w: number; h: number }) => void
  onBarRemove: (id: string) => void
}

// Minimum bar size is MIN_BAR_SIZE (models/constants.ts).
// Pointer travel (px) before a press becomes a move-drag: a tap must only
// select the bar, never nudge it.
const DRAG_THRESHOLD = 4

type DragState =
  | { mode: 'move'; id: string; startX: number; startY: number; startRect: { width: number; height: number }; armed: boolean }
  | { mode: 'resize'; id: string; startX: number; startY: number; startRect: { width: number; height: number }; armed: boolean }
  | null

export function BarOverlay(props: BarOverlayProps) {
  const t = useT()
  const [drag, setDrag] = createSignal<DragState>(null)
  // Selection model: only the SELECTED bar is draggable and shows its
  // controls (delete chip + resize handle). Every gesture then has exactly
  // one meaning — the old layout stacked a 44px remove button and a 44px
  // resize handle on the same bar edge (overlapping on short bars) and let
  // the remove button's pointerdown arm the move-drag, so one intent often
  // fired another. Controls now exist on one bar at a time and never
  // compete with a neighbouring bar's hit zones.
  const [selectedId, setSelectedId] = createSignal<string | null>(null)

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
  function beginDrag(e: PointerEvent, bar: RedactionBar, mode: 'move' | 'resize') {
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
    // threshold (a tap selects, it does not move). The resize handle is an
    // explicit control — it drags immediately.
    setDrag({
      mode,
      id: bar.id,
      startX: e.clientX,
      startY: e.clientY,
      startRect,
      armed: mode === 'resize',
    })
  }

  function handlePointerMove(e: PointerEvent) {
    const d = drag()
    if (!d) return
    const bar = props.bars.find((b) => b.id === d.id)
    if (!bar) return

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

    if (d.mode === 'move') {
      props.onBarMove(d.id, {
        x: Math.max(0, Math.min(1 - bar.w, bar.x + deltaX)),
        y: Math.max(0, Math.min(1 - bar.h, bar.y + deltaY)),
        w: bar.w,
        h: bar.h,
      })
    } else {
      props.onBarMove(d.id, {
        x: bar.x,
        y: bar.y,
        w: Math.max(MIN_BAR_SIZE, Math.min(1 - bar.x, bar.w + deltaX)),
        h: Math.max(MIN_BAR_SIZE, Math.min(1 - bar.y, bar.h + deltaY)),
      })
    }

    // Re-baseline per move (BarOverlay pattern, review I6): each patch lands
    // on an already-patched (possibly clamped) value, so accumulating the
    // delta from pointer-down would re-apply the clamped-away amount and
    // offset the box from the pointer ("sticks then jumps" on reversal).
    setDrag({ ...d, armed: true, startX: e.clientX, startY: e.clientY })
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
              {/* Delete chip: anchored above the bar, flipped below when the
                  bar hugs the top edge and left-anchored when it hugs the
                  left, so it always stays inside the stage. Offsets are
                  bar-relative px (this wrapper lives inside the bar) — stage
                  percentages would resolve against the bar's own height
                  and drop the chip onto the bar, covering the grab area.
                  The wrapper eats pointerdown — pressing the chip must
                  never arm a move-drag. */}
              <div
                class="absolute z-10"
                style={{
                  top: bar.y * 100 >= 12 ? '-36px' : 'calc(100% + 4px)',
                  ...((bar.x + bar.w) * 100 < 40 ? { left: '0' } : { right: '0' }),
                  'touch-action': 'none',
                }}
                onPointerDown={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  class="flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 shadow-md hover:bg-gray-50 dark:bg-gray-800 dark:text-gray-100 dark:hover:bg-gray-700"
                  onClick={(e) => {
                    e.stopPropagation()
                    setSelectedId(null)
                    props.onBarRemove(bar.id)
                  }}
                  aria-label={t('editor.removeBar')}
                >
                  <span class="text-sm font-bold text-gray-700 dark:text-gray-200" aria-hidden="true">
                    ×
                  </span>
                  <span class="text-xs font-medium text-gray-700 dark:text-gray-200">
                    {t('editor.removeBar')}
                  </span>
                </button>
              </div>

              {/* Resize handle (bottom-right): 44px touch target around a
                  visible corner dot. Selected bar only. */}
              <div
                class="absolute -bottom-3 -right-3 w-11 h-11 flex items-end justify-end cursor-nwse-resize"
                style={{ 'touch-action': 'none' }}
                onPointerDown={(e) => beginDrag(e, bar, 'resize')}
                aria-hidden="true"
              >
                <span class="w-4 h-4 m-1 bg-white rounded-full shadow" />
              </div>
            </Show>
          </div>
        )}
      </For>
    </div>
  )
}