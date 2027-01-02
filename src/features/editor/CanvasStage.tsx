import { createEffect, onCleanup, createSignal, Show } from 'solid-js'
import type { CropResult, RedactionBar, WatermarkState } from '../../models/types'
import { DNI_ASPECT_RATIO } from '../../models/constants'
import { drawWatermark } from '../../lib/watermark'
import { BarOverlay } from './BarOverlay'
import { WatermarkOverlay } from './WatermarkOverlay'

interface CanvasStageProps {
  crop: CropResult | null
  bars: RedactionBar[]
  bw: boolean
  watermark: WatermarkState
  onBarMove: (id: string, rect: { x: number; y: number; w: number; h: number }) => void
  onBarRemove: (id: string) => void
  selectedBarId?: string | null
  onBarSelect?: (id: string | null) => void
  onWatermarkPatch: (patch: Partial<WatermarkState>) => void
}

export function CanvasStage(props: CanvasStageProps) {
  let canvasRef: HTMLCanvasElement | undefined
  let watermarkCanvasRef: HTMLCanvasElement | undefined
  const [canvasSize, setCanvasSize] = createSignal({ width: 0, height: 0 })

  createEffect(() => {
    const crop = props.crop
    const bw = props.bw

    if (!canvasRef || !crop) return

    const canvas = canvasRef
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    // Set canvas size to match crop.
    canvas.width = crop.width
    canvas.height = crop.height
    setCanvasSize({ width: crop.width, height: crop.height })

    // Clear.
    ctx.clearRect(0, 0, canvas.width, canvas.height)

    // Apply grayscale if enabled.
    if (bw) {
      ctx.filter = 'grayscale(1)'
    } else {
      ctx.filter = 'none'
    }

    // Draw the corrected image only. The watermark is painted on its own
    // overlay canvas above the bar layer (see below), so bars never
    // cover it — matching paintRedacted's bars-then-watermark order.
    ctx.drawImage(crop.canvas, 0, 0)

    // Reset filter.
    ctx.filter = 'none'
  })

  // Watermark layer: redrawn whenever the crop or any watermark field
  // changes, on a canvas stacked above the DOM bar overlay.
  createEffect(() => {
    const crop = props.crop
    const wm = props.watermark
    // Read every field the renderer uses so the effect re-runs on any patch.
    void wm.text
    void wm.x
    void wm.y
    void wm.w
    void wm.h
    void wm.fontSize
    void wm.rotation

    const canvas = watermarkCanvasRef
    if (!canvas || !crop) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    canvas.width = crop.width
    canvas.height = crop.height
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    drawWatermark(ctx, canvas.width, canvas.height, wm)
  })

  onCleanup(() => {
    // Cleanup if needed.
  })

  const ratio = () =>
    props.crop ? props.crop.width / props.crop.height : DNI_ASPECT_RATIO

  return (
    <div
      class="relative mx-auto w-full"
      style={{
        'aspect-ratio': `${ratio()}`,
        // Landscape phones: cap the WIDTH so the 70vh height cap can never
        // squeeze the image out of its aspect ratio (spec §7.3). The canvas
        // fills this box, so its displayed ratio always matches the crop.
        'max-width': `min(100%, calc(70vh * ${ratio()}))`,
      }}
    >
      <canvas ref={canvasRef} class="w-full h-full rounded-lg" />
      <BarOverlay
        bars={props.bars}
        canvasSize={canvasSize()}
        onBarMove={props.onBarMove}
        onBarRemove={props.onBarRemove}
        selectedId={props.selectedBarId}
        onSelect={props.onBarSelect}
      />
      {/* Above the bars: the watermark must read over redactions, as in
          the export. pointer-events-none so bar drags keep working. */}
      <canvas
        ref={watermarkCanvasRef}
        class="absolute inset-0 w-full h-full pointer-events-none"
        aria-hidden="true"
      />
      <Show when={props.watermark.text.trim()}>
        <WatermarkOverlay
          watermark={props.watermark}
          onPatch={props.onWatermarkPatch}
        />
      </Show>
    </div>
  )
}
