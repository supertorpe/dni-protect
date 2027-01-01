import { createEffect, createSignal, onCleanup, onMount, Show, type Accessor, type JSX } from 'solid-js'
import { useT } from '../../i18n'
import {
  useEditorState,
  applyDetection,
  applyAutoCaptureDetection,
  cancelPendingDetection,
} from '../../models/editor-state'
import {
  backAction,
  nextLabelKey,
  stepIndex,
  stepTotal,
  type WizardState,
} from '../../models/wizard-state'
import { WizardCaptureStep } from './WizardCaptureStep'
import { WizardDetectStep } from './WizardDetectStep'
import { ObfuscateStep } from './ObfuscateStep'
import { WizardFinalStep } from './WizardFinalStep'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import type { Quad, Side } from '../../models/types'

interface WizardModalProps {
  onClose: () => void
  /** Wizard navigation state — the machine lives in the parent (editor-state, Task 17). */
  wizard: Accessor<WizardState>
  wizardGo: () => void
  wizardBack: () => void
  wizardChooseFrontOnly: () => void
  wizardAddBack: () => void
  wizardEditSideFromFinal: (side: Side) => void
  /** Retake the current side's photo (back to capture, same side). */
  wizardRetake: () => void
}

const STEP_KEYS = [
  'wizard.stepCapture',
  'wizard.stepDetect',
  'wizard.stepObfuscate',
  'wizard.stepFinal',
] as const

const SIDES: Side[] = ['front', 'back']

/**
 * Wizard shell (plan Task 16, spec §6): full-screen dialog, docura-style
 * header (step-of-total + side + numbered pills + close), step content, and
 * a footer owned here (Back / front-only / primary Next). Navigation state
 * is injected — this component renders the machine, it does not own it.
 *
 * Discard rules (spec §6): closing confirms when any side was captured or
 * edited, or on the final step (images are memory-only — closing discards
 * them). Retaking confirms only when the side has edits.
 */
export function WizardModal(props: WizardModalProps): JSX.Element {
  const t = useT()
  const state = useEditorState()
  let dialogRef: HTMLDialogElement | undefined

  const [pendingCloseConfirm, setPendingCloseConfirm] = createSignal(false)
  const [pendingRetake, setPendingRetake] = createSignal(false)
  // An import decode is in flight in the capture step (review I5): the
  // capture step reports it so closing mid-import confirms like any other
  // unsaved work.
  const [importPending, setImportPending] = createSignal(false)
  // Front-obfuscate "Reverso" switch: ON continues into the back pass, OFF
  // finishes front-only (replaces the old "Solo anverso" button). Resets to
  // checked whenever the front-obfuscate step is (re-)entered.
  const [includeBack, setIncludeBack] = createSignal(true)
  let lastObfFrontKey: string | null = null
  createEffect(() => {
    const w = props.wizard()
    const key = w.step === 'obfuscate' && w.side === 'front' ? 'obf-front' : null
    if (key !== null && key !== lastObfFrontKey) setIncludeBack(true)
    lastObfFrontKey = key
  })
  // The detect step's confirm action, registered by the step so the footer
  // can offer the accept action ("Siguiente") without holding the
  // CornerEditor instance (F-09). Null off the detect step.
  const [confirmCorners, setConfirmCorners] = createSignal<(() => void) | null>(null)
  // Wrap the value: a bare function passed to a signal setter is treated
  // as an updater, not as the new value.
  const registerConfirmCorners = (confirm: (() => void) | null): void => {
    setConfirmCorners(() => confirm)
  }

  // Keep editor-state's side in sync with the wizard's — confirmManualCorners
  // and friends read side() and must finalize the side the user is looking at.
  createEffect(() => {
    state.setWorkingSide(props.wizard().side)
  })

  // jsdom lacks dialog.showModal/close — feature-detect both.
  onMount(() => {
    if (typeof dialogRef?.showModal === 'function') dialogRef.showModal()
  })
  onCleanup(() => {
    if (typeof dialogRef?.close === 'function' && dialogRef.open) dialogRef.close()
  })

  function hasUnsavedWork(): boolean {
    const wiz = props.wizard()
    // Final step: the finished images exist only in memory (spec §6).
    if (wiz.step === 'final') return true
    // A photo awaits confirmation, an import decode is in flight (review
    // I5), or any side was captured/edited.
    if (state.cornerPending()) return true
    if (importPending()) return true
    return SIDES.some((s) => state.sources()[s] !== null || state.hasSideEdits(s))
  }

  function requestClose(): void {
    if (pendingCloseConfirm() || pendingRetake()) return
    if (hasUnsavedWork()) {
      setPendingCloseConfirm(true)
      return
    }
    props.onClose()
  }

  function requestRetake(): void {
    if (state.hasSideEdits(props.wizard().side)) {
      setPendingRetake(true)
      return
    }
    props.wizardRetake()
  }

  function handleDialogCancel(e: Event): void {
    e.preventDefault()
    // Escape peels the innermost confirm first. When focus sits inside a
    // ConfirmDialog, its own Escape handler consumes the keydown (review
    // I7: preventDefault suppresses this native cancel), so this handler
    // does NOT run for that press — the confirm closes cleanly instead of
    // being re-armed. This handler runs when focus is outside any
    // ConfirmDialog (or none is open): close the innermost confirm, or
    // prompt to close the wizard when no confirm is showing.
    if (pendingRetake()) {
      setPendingRetake(false)
      return
    }
    if (pendingCloseConfirm()) {
      setPendingCloseConfirm(false)
      return
    }
    requestClose()
  }

  function handleBack(): void {
    const action = backAction(props.wizard())
    if (action === 'close') {
      requestClose()
      return
    }
    props.wizardBack()
  }

  function handleImageReady(bitmap: ImageBitmap, detectedCorners?: Quad): void {
    const side = props.wizard().side
    state.setWorkingSide(side)
    // A fresh photo supersedes any in-flight work (review C1): bump the
    // detection epoch so a stale detection/crop resolution is dropped and
    // the spinner is cleared BEFORE the new detection starts — otherwise
    // applyDetection's re-entrancy guard would silently drop the new
    // photo's detection while the machine already advanced.
    cancelPendingDetection()
    // Fresh photo: park the bitmap for the corner editor and advance.
    state.setPendingBitmap(bitmap)
    props.wizardGo()
    if (detectedCorners) {
      // Auto-capture: the preview quad decided WHEN to shoot, but the
      // captured still still gets ML detection (the preview quad is only
      // a fallback seed if ML finds nothing).
      void applyAutoCaptureDetection(bitmap, detectedCorners)
    } else {
      // Manual shutter / gallery import: no preview shape, run detection.
      state.clearDetectedCorners()
      void applyDetection(bitmap)
    }
  }

  const showIncludeBack = () => {
    const wiz = props.wizard()
    return wiz.step === 'obfuscate' && wiz.side === 'front' && !wiz.backDone && !wiz.frontOnly
  }

  // Footer "Siguiente" on obfuscate: the Reverso switch decides the route —
  // ON advances into the back pass, OFF finishes front-only.
  function handleContinue(): void {
    if (showIncludeBack() && !includeBack()) {
      props.wizardChooseFrontOnly()
      return
    }
    props.wizardGo()
  }

  const currentPill = () => stepIndex(props.wizard())

  function pillClass(i: number): string {
    const base = 'inline-flex items-center gap-1 rounded-full px-2 py-1'
    if (i === currentPill()) return `${base} bg-ink text-on-dark dark:bg-on-dark dark:text-ink`
    if (i < currentPill()) return `${base} bg-hairline-light text-ink dark:bg-surface-elevated dark:text-on-dark`
    return `${base} text-mute dark:text-on-dark-mute`
  }

  return (
    <dialog
      ref={dialogRef}
      onCancel={handleDialogCancel}
      class="m-0 h-dvh w-screen max-h-none max-w-none border-0 bg-white p-0 text-ink backdrop:bg-black/70 dark:bg-black dark:text-on-dark"
    >
      <div class="flex h-full flex-col">
        <header class="border-b border-hairline-light bg-white px-4 py-3 dark:border-hairline-dark dark:bg-black">
          <div class="flex items-center justify-between gap-2">
            <div>
              <p class="text-sm text-mute dark:text-on-dark-mute">
                {t('wizard.stepOf', {
                  current: String(currentPill() + 1),
                  total: String(stepTotal(props.wizard())),
                })}
                <Show when={props.wizard().step !== 'final'}>
                  {' · '}
                  {t(props.wizard().side === 'front' ? 'editor.front' : 'editor.back')}
                </Show>
              </p>
              <h2 class="text-lg font-semibold">{t(STEP_KEYS[currentPill()])}</h2>
            </div>
            <button
              type="button"
              class="inline-flex h-10 w-10 items-center justify-center rounded-full text-xl hover:bg-surface-soft dark:hover:bg-surface-elevated"
              aria-label={t('nav.close')}
              onClick={requestClose}
            >
              <span aria-hidden="true">✕</span>
            </button>
          </div>
          <ol class="mt-3 flex items-center gap-2 text-xs">
            {STEP_KEYS.map((key, i) => (
              <li class="flex items-center gap-2">
                <span class={pillClass(i)}>
                  <span class="font-semibold">{i + 1}</span>
                  <span class="hidden sm:inline">{t(key)}</span>
                </span>
                {i < STEP_KEYS.length - 1 && (
                  <span class="text-hairline-light dark:text-hairline-dark" aria-hidden="true">/</span>
                )}
              </li>
            ))}
          </ol>
        </header>

        <div class="min-h-0 flex-1 overflow-y-auto p-4">
          <Show when={props.wizard().step === 'capture'}>
            <WizardCaptureStep
              side={props.wizard().side}
              onImageReady={handleImageReady}
              onImportPendingChange={setImportPending}
            />
          </Show>
          <Show when={props.wizard().step === 'detect'}>
            <WizardDetectStep
              side={props.wizard().side}
              onRetake={requestRetake}
              onConfirmReady={registerConfirmCorners}
            />
          </Show>
          <Show when={props.wizard().step === 'obfuscate'}>
            <ObfuscateStep
              side={props.wizard().side}
              includeBack={includeBack()}
              onIncludeBackChange={setIncludeBack}
              showIncludeBack={showIncludeBack()}
            />
          </Show>
          <Show when={props.wizard().step === 'final'}>
            <WizardFinalStep
              onEditSide={props.wizardEditSideFromFinal}
              onAddBack={props.wizardAddBack}
              onFinish={props.onClose}
            />
          </Show>
        </div>

        <footer class="flex items-center justify-between gap-2 border-t border-hairline-light bg-white px-4 py-3 dark:border-hairline-dark dark:bg-black">
          <button type="button" class="btn btn-outline" onClick={handleBack}>
            {t('wizard.back')}
          </button>
          <div class="flex items-center gap-2">
            <Show when={props.wizard().step === 'detect'}>
              {/* Accept action (was the corner editor's toolbar apply): the
                  detect step's confirm action fires onConfirm →
                  confirmManualCorners, the sole machine advancer. Disabled
                  while a detection/crop is in flight — the commit guard
                  would silently bail otherwise. */}
              <button
                type="button"
                class="btn btn-primary"
                disabled={state.processing()}
                onClick={() => confirmCorners()?.()}
              >
                {t('wizard.next')}
              </button>
            </Show>
            <Show when={nextLabelKey(props.wizard()) !== null}>
              <button type="button" class="btn btn-primary" onClick={handleContinue}>
                {t(nextLabelKey(props.wizard())!)}
              </button>
            </Show>
          </div>
        </footer>
      </div>

      <ConfirmDialog
        open={pendingCloseConfirm()}
        title={t('wizard.closeConfirm.title')}
        message={t('wizard.closeConfirm.body')}
        confirmLabel={t('wizard.closeConfirm.confirm')}
        cancelLabel={t('wizard.closeConfirm.cancel')}
        onConfirm={() => {
          setPendingCloseConfirm(false)
          props.onClose()
        }}
        onCancel={() => setPendingCloseConfirm(false)}
      />
      <ConfirmDialog
        open={pendingRetake()}
        title={t('wizard.retakeConfirm.title')}
        message={t('wizard.retakeConfirm.body')}
        confirmLabel={t('wizard.retakeConfirm.confirm')}
        cancelLabel={t('wizard.retakeConfirm.cancel')}
        onConfirm={() => {
          setPendingRetake(false)
          props.wizardRetake()
        }}
        onCancel={() => setPendingRetake(false)}
      />
    </dialog>
  )
}