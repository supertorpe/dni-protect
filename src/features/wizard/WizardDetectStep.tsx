import { Show, createEffect, createMemo, onCleanup, type JSX } from 'solid-js'
import { useT } from '../../i18n'
import { CornerAdjust } from '../editor/CornerAdjust'
import { defaultInsetQuad } from '../../lib/geometry'
import { useEditorState, confirmManualCorners } from '../../models/editor-state'
import type { CornerEditor } from 'scanic'
import type { CornerPoints, Side } from '../../models/types'

interface WizardDetectStepProps {
  side: Side
  onRetake: () => void
  /**
   * Registers a domain-level confirm action so the WizardModal footer can
   * offer the accept action ("Siguiente") without knowing the CornerEditor
   * instance — the editor stays owned by this step (F-09).
   */
  onConfirmReady?: (confirm: (() => void) | null) => void
}

/**
 * Wizard detect step (plan Task 13, spec §6): ALWAYS shown after capture.
 * Detection seeds the corner editor — a trusted quad comes from
 * `detectedCorners`, otherwise the default inset quad. The user adjusts the
 * corners and accepts via the wizard footer's "Siguiente", which calls the
 * confirm action this step registers (the editor instance itself never
 * leaves this step); retake stays reachable via Escape (onCancel) and the
 * entry guard.
 *
 * Ported from DetectScreen.tsx (deleted in Task 20). Differences: navigation
 * goes through props (the wizard machine owns the steps), and the guard's
 * step() check is structural — this component only mounts on the detect step.
 *
 * Review I2/I3 fixes: the commit (confirmManualCorners → finalizeSide) is the
 * SOLE machine advancer — the step never pre-advances the wizard, so a
 * refused or dropped commit can never leave the machine on an empty obfuscate
 * shell. The entry guard distinguishes "no photo at all" (→ capture) from
 * "side committed, revisiting via Back from obfuscate" (re-seed the editor
 * from the side's source photo).
 */
export function WizardDetectStep(props: WizardDetectStepProps): JSX.Element {
  const t = useT()
  const state = useEditorState()

  // The bitmap the corner editor works on: the pending photo when one
  // exists, otherwise the side's committed source (revisit via Back from
  // obfuscate — review I3). Null only in the window before the guard effect
  // seeds it, or when it is about to route to capture.
  const activeBitmap = createMemo<ImageBitmap | null>(() => {
    const pending = state.cornerPending()
    if (pending) return pending
    return state.sources()[props.side]
  })

  // scanic's corner editor wants a DOM canvas, not an ImageBitmap: draw the
  // active bitmap once and hand that over (DetectScreen pattern).
  const sourceCanvas = createMemo<HTMLCanvasElement | null>(() => {
    const bitmap = activeBitmap()
    if (!bitmap) return null
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d')
    if (ctx) ctx.drawImage(bitmap, 0, 0)
    return canvas
  })

  // Seed the editor with the quad detection trusted; on a revisit (Back
  // from obfuscate) with no fresh detection, restore the rectangle the
  // user confirmed on the previous pass; otherwise fall back to the
  // default inset quad so handles start near the card edges.
  const initialCorners = createMemo<CornerPoints | undefined>(() => {
    const bitmap = activeBitmap()
    if (!bitmap) return undefined
    const detected = state.detectedCorners()
    if (detected) return detected
    const confirmed = state.lastConfirmedCorners()[props.side]
    if (confirmed) return confirmed
    const quad = defaultInsetQuad(bitmap.width, bitmap.height)
    return {
      topLeft: quad[0],
      topRight: quad[1],
      bottomRight: quad[2],
      bottomLeft: quad[3],
    }
  })

  // Guard (DetectScreen pattern, minus its step() check): this component only
  // mounts on the wizard's detect step. A missing pending bitmap means either
  // (a) the flow landed here without a photo at all — send the user back to
  // capture — or (b) the side is already committed and this is a revisit via
  // Back from obfuscate (review I3): re-seed the corner editor with the
  // side's committed source so confirm keeps working on it.
  // On a confirm commit, cornerPending nulls atomically with the wizard
  // leaving this step (editor-state batches it), and Solid disposes this
  // effect with the unmount before it can re-run.
  createEffect(() => {
    if (state.cornerPending()) return
    const committed = state.sources()[props.side]
    if (committed) {
      state.setPendingBitmap(committed)
      return
    }
    props.onRetake()
  })

  // Review I3/I4 hardening: never leave a SEEDED cornerPending behind when
  // the step unmounts. The seeded value is exactly the side's committed
  // source (a fresh pending photo is never that — finalizeSide nulls
  // cornerPending on commit), so the identity check distinguishes seeding
  // residue from real state. Without it, a guard-effect re-run during the
  // unmount flush (Solid runs queued effects before Show tears the subtree
  // down) could re-seed just before disposal and strand the photo for the
  // next side to render.
  onCleanup(() => {
    const committed = state.sources()[props.side]
    if (committed !== null && state.cornerPending() === committed) {
      state.setPendingBitmap(null)
    }
  })

  const handleEditorReady = (editor: CornerEditor | null): void => {
    props.onConfirmReady?.(editor ? () => editor.confirm() : null)
  }

  return (
    <div class="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <div class="flex flex-col gap-1">
        <span class="text-xs font-medium uppercase tracking-wide text-[#71717a] dark:text-[#a1a1aa]">
          {t('wizard.stepDetect')} ·{' '}
          {t(props.side === 'front' ? 'editor.front' : 'editor.back')}
        </span>
        <h2 class="text-lg font-semibold">{t('detect.adjustCorners')}</h2>
        {/* Review I8: the failure banner must not render during the in-flight
            window of a happy-path detection — cornerPending is parked before
            detection starts, so gate on processing too. */}
        <Show when={state.cornerPending() && !state.detectedCorners() && !state.processing()}>
          <p class="text-sm text-[#71717a] dark:text-[#a1a1aa]">{t('detect.failed')}</p>
        </Show>
      </div>

      <Show when={state.processing()}>
        <p role="status" class="rounded-md bg-[#f4f4f4] p-3 text-sm dark:bg-[#16181a]">
          {t('detect.processing')}
        </p>
      </Show>

      <CornerAdjust
        image={sourceCanvas()!}
        initialCorners={initialCorners()}
        onConfirm={(corners) => {
          // Commit-driven navigation (review I2): confirmManualCorners →
          // finalizeSide is the SOLE machine advancer — it advances
          // detect → obfuscate when the crop commits. The commit bails on
          // the processing guard (double-click, click during detection) and
          // simply leaves the user here; the processing banner is the
          // feedback.
          void confirmManualCorners(corners)
        }}
        onCancel={props.onRetake}
        onEditorReady={handleEditorReady}
      />
    </div>
  )
}