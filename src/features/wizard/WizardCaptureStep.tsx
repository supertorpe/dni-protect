import { Show, createEffect, createMemo, createSignal, onCleanup, type JSX } from 'solid-js'
import { useT } from '../../i18n'
import { Camera, ImagePlus, X, RefreshCcw, Flashlight, FlashlightOff, ScanLine } from '../../components/icons'
import { decodeImageFile, MAX_IMPORT_FILE_BYTES } from '../capture/captureImage'
import { createPreviewDetection } from '../capture/usePreviewDetection'
import { computeDisplayRect, computeGuideRect, mapQuadToDisplay } from '../capture/previewDetection'
import { createCameraFlow } from './useCameraFlow'
import type { Quad, Side } from '../../models/types'

interface WizardCaptureStepProps {
  side: Side
  /** Auto-capture passes the preview-detected quad (clipped-bitmap coords). */
  onImageReady: (bitmap: ImageBitmap, detectedCorners?: Quad) => void
  /**
   * Reports an in-flight import decode so the wizard can count it as unsaved
   * work (review I5): closing mid-import confirms instead of silently
   * discarding the user's photo. Reset on unmount.
   */
  onImportPendingChange?: (pending: boolean) => void
}

const CARD_CLASS =
  'flex min-h-[220px] flex-col items-center justify-center gap-4 rounded-[20px] border border-[#e2e2e7] bg-[#f4f4f4] p-8 text-[#191c1f] hover:bg-[#ebebeb] dark:border-[rgba(255,255,255,0.12)] dark:bg-[#16181a] dark:text-white dark:hover:bg-[#1f2226]'
const CTRL_CLASS =
  'btn btn-outline inline-flex h-12 w-12 items-center justify-center p-0'
// 80×80 primary controls (capture / cancel): deliberately oversized touch
// targets — the two actions a one-handed camera grip needs most.
const BIG_PRIMARY_CLASS =
  'btn btn-primary inline-flex h-20 w-20 items-center justify-center p-0'
const BIG_OUTLINE_CLASS =
  'btn btn-outline inline-flex h-20 w-20 items-center justify-center p-0'

/**
 * Capture step (plan Task 12): docura's choice-card UI (Foto / Importar) with
 * dni-protect's import guards intact — the size cap is checked BEFORE decoding
 * (dimensions are only known after the decode that causes the memory pressure)
 * and a decode failure is reported as a file error, not a camera error.
 * Back navigation belongs to the modal footer (Task 16), so no onBack here.
 */
export function WizardCaptureStep(props: WizardCaptureStepProps): JSX.Element {
  const t = useT()
  const [fileError, setFileError] = createSignal<string | null>(null)
  const [autoCaptureEnabled, setAutoCaptureEnabled] = createSignal(true)
  const [containerSize, setContainerSize] = createSignal({ w: 0, h: 0 })
  const [videoSize, setVideoSize] = createSignal({ w: 0, h: 0 })
  let videoEl: HTMLVideoElement | undefined
  let fileInputEl: HTMLInputElement | undefined
  let frameObserver: ResizeObserver | undefined

  // The proposed frame in video pixels: the overlay renders the same rect
  // scaled into the letterboxed display, preview detection scans only this
  // rect (never the whole capture), and captures are clipped to it.
  const videoGuide = createMemo(() => {
    const { w: vw, h: vh } = videoSize()
    if (vw <= 0 || vh <= 0) return null
    return computeGuideRect(vw, vh)
  })

  const flow = createCameraFlow({
    getVideoRef: () => videoEl,
    getGuideRect: () => videoGuide(),
    onImageReady: props.onImageReady,
  })

  // Live framing aid: classical detection on the preview; auto-capture
  // reuses the manual shutter path (guide-clipped frame) and forwards the
  // triggering quad as a fallback seed — the still still gets ML detection.
  const preview = createPreviewDetection({
    getVideoRef: () => videoEl,
    getGuideRect: () => videoGuide(),
    isActive: () => flow.cameraStatus() === 'active' && autoCaptureEnabled(),
    onAutoCapture: (quad) => void flow.handleCapturePhoto(quad),
  })

  createEffect(() => {
    if (flow.cameraStatus() === 'active' && autoCaptureEnabled()) preview.start()
    else preview.stop()
  })

  // Guide rect in container pixels, fitted inside the letterboxed video
  // area (not the whole frame) so it stays aligned with the preview.
  const guide = createMemo(() => {
    const { w, h } = containerSize()
    const { w: vw, h: vh } = videoSize()
    if (w <= 0 || h <= 0 || vw <= 0 || vh <= 0) return null
    const display = computeDisplayRect(vw, vh, w, h)
    const inner = computeGuideRect(display.w, display.h)
    return { x: display.x + inner.x, y: display.y + inner.y, w: inner.w, h: inner.h }
  })
  const displayQuad = createMemo(() => {
    const quad = preview.detectedQuad()
    const { w, h } = containerSize()
    const { w: vw, h: vh } = videoSize()
    if (!quad || w <= 0 || h <= 0 || vw <= 0 || vh <= 0) return null
    return mapQuadToDisplay(quad, vw, vh, w, h)
  })

  // Component lifecycle guard (review I5): the import decode can resolve
  // after the wizard closed or navigated away — its continuation must not
  // deliver a photo into a discarded session.
  let alive = true

  onCleanup(() => {
    alive = false
    preview.stop()
    frameObserver?.disconnect()
    // Never leave the modal counting a phantom pending import after the
    // step is gone (e.g. Back on the back pass mid-decode).
    props.onImportPendingChange?.(false)
    flow.stopCurrentCamera()
  })

  async function handleFileChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    if (!file) return
    setFileError(null)
    // Size guard BEFORE decoding (F-guard): the file size is the enforceable
    // pre-decode bound. Expected rejection — localized message, no console
    // error, and decodeImageFile is never called.
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setFileError('capture.fileTooLarge')
      input.value = ''
      return
    }
    // Mark the import in flight (review I5): the modal counts it as unsaved
    // work until the decode settles.
    props.onImportPendingChange?.(true)
    try {
      const bitmap = await decodeImageFile(file)
      // The wizard may have closed or navigated during the decode (review
      // I5): a discarded session must not be resurrected by a late
      // resolution.
      if (!alive) return
      props.onImageReady(bitmap)
    } catch (err) {
      if (!alive) return
      // An import failure is not a camera failure: report it as such.
      console.error('Image import failed:', err)
      setFileError('capture.fileError')
    } finally {
      props.onImportPendingChange?.(false)
      input.value = ''
    }
  }

  return (
    <div class={`mx-auto w-full max-w-4xl ${flow.captureMode() === 'camera' ? 'flex h-full min-h-0 flex-col' : 'space-y-4'}`}>
      <Show when={flow.captureMode() === 'choose'}>
        <div class="grid gap-4 sm:grid-cols-2">
          <button type="button" class={CARD_CLASS} onClick={() => void flow.choosePhoto()}>
            <Camera class="size-10" />
            <span class="text-[20px] font-medium">{t('wizard.capture.takePhoto')}</span>
          </button>
          <button type="button" class={CARD_CLASS} onClick={() => fileInputEl?.click()}>
            <ImagePlus class="size-10" />
            <span class="text-[20px] font-medium">{t('wizard.capture.fromGallery')}</span>
          </button>
        </div>
      </Show>

      <Show when={flow.captureMode() === 'camera'}>
        <div
          class="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-[20px] bg-neutral-950"
          ref={(el) => {
            // Re-observe on every (re)mount: a cached observer left on a
            // detached frame would freeze containerSize and misplace the
            // guide on the next camera session.
            frameObserver?.disconnect()
            frameObserver = undefined
            if (el && typeof ResizeObserver !== 'undefined') {
              frameObserver = new ResizeObserver((entries) => {
                const rect = entries[0]?.contentRect
                if (rect) setContainerSize({ w: rect.width, h: rect.height })
              })
              frameObserver.observe(el)
            }
          }}
        >
          <video
            ref={(el) => {
              videoEl = el
            }}
            class="h-full w-full object-contain"
            autoplay
            muted
            playsinline
            onLoadedMetadata={(e) => {
              const v = e.currentTarget
              setVideoSize({ w: v.videoWidth, h: v.videoHeight })
            }}
          />
          <Show when={guide()}>
            {(g) => (
              <svg
                class="pointer-events-none absolute inset-0 h-full w-full"
                viewBox={`0 0 ${containerSize().w} ${containerSize().h}`}
                aria-hidden="true"
              >
                <rect
                  x={g().x}
                  y={g().y}
                  width={g().w}
                  height={g().h}
                  fill="none"
                  stroke={preview.ready() ? '#34d399' : 'rgba(255,255,255,0.85)'}
                  stroke-width="3"
                  stroke-dasharray={preview.ready() ? undefined : '10 8'}
                />
                <Show when={displayQuad()}>
                  {(quad) => (
                    <polygon
                      points={quad().map((p) => `${p.x},${p.y}`).join(' ')}
                      fill={preview.ready() ? 'rgba(52,211,153,0.25)' : 'rgba(255,255,255,0.12)'}
                      stroke={preview.ready() ? '#34d399' : 'rgba(255,255,255,0.7)'}
                      stroke-width="2"
                    />
                  )}
                </Show>
              </svg>
            )}
          </Show>
          <Show when={guide() && autoCaptureEnabled()}>
            <p
              role="status"
              class="pointer-events-none absolute inset-x-0 bottom-3 mx-auto w-fit rounded-full bg-black/60 px-4 py-1.5 text-sm font-medium text-white"
            >
              {t(preview.ready() ? 'wizard.capture.ready' : 'wizard.capture.alignDni')}
            </p>
          </Show>
        </div>
        <div class="mt-3 flex shrink-0 flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            class={BIG_PRIMARY_CLASS}
            onClick={() => void flow.handleCapturePhoto()}
            disabled={flow.cameraStatus() !== 'active'}
            aria-label={t('wizard.capture.capture')}
            title={t('wizard.capture.capture')}
          >
            <Camera class="size-8" />
          </button>
          <button
            type="button"
            class={BIG_OUTLINE_CLASS}
            onClick={() => {
              flow.stopCurrentCamera()
              flow.setCaptureMode('choose')
            }}
            aria-label={t('wizard.capture.stopCamera')}
            title={t('wizard.capture.stopCamera')}
          >
            <X class="size-8" />
          </button>
          <button
            type="button"
            class={CTRL_CLASS}
            aria-pressed={autoCaptureEnabled()}
            aria-label={t('wizard.capture.autoCapture')}
            title={t('wizard.capture.autoCapture')}
            onClick={() => setAutoCaptureEnabled((v) => !v)}
          >
            <ScanLine class="size-5" />
          </button>
          <Show when={flow.devices().length > 1 && !!flow.stream()}>
            <button
              type="button"
              class={CTRL_CLASS}
              onClick={() => void flow.handleSwitchCamera()}
              aria-label={t('wizard.capture.switchCamera')}
              title={t('wizard.capture.switchCamera')}
            >
              <RefreshCcw class="size-5" />
            </button>
          </Show>
          <Show when={flow.canTorch() && !!flow.stream()}>
            <button
              type="button"
              class={CTRL_CLASS}
              onClick={() => void flow.handleTorch()}
              aria-label={flow.torchOn() ? t('wizard.capture.torchOn') : t('wizard.capture.torchOff')}
              title={flow.torchOn() ? t('wizard.capture.torchOn') : t('wizard.capture.torchOff')}
            >
              <Show when={flow.torchOn()} fallback={<Flashlight class="size-5" />}>
                <FlashlightOff class="size-5" />
              </Show>
            </button>
          </Show>
        </div>
      </Show>

      {/* Always mounted so the Importar card can trigger it in any mode. */}
      <input
        ref={(el) => {
          fileInputEl = el
        }}
        class="sr-only"
        type="file"
        accept="image/*"
        aria-label={t('wizard.capture.fromGallery')}
        onChange={(e) => void handleFileChange(e)}
      />

      <Show when={flow.cameraError()}>
        {(key) => (
          <p role="alert" class="rounded-md bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-200">
            {t(`capture.cameraError.${key()}`)}
          </p>
        )}
      </Show>
      <Show when={fileError()}>
        {(key) => (
          <p role="alert" class="rounded-md bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-200">
            {t(key())}
          </p>
        )}
      </Show>
    </div>
  )
}