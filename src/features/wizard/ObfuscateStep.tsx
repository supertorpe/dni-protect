import { Show, createSignal, type JSX } from 'solid-js'
import { useT } from '../../i18n'
import {
  useEditorState,
  moveBar,
  removeBar,
  addManualBar,
  resetDefaults,
  setWatermarkText,
  patchWatermark,
  bumpWatermarkFontSize,
  setHighAccuracy,
  acceptSuggestion,
  dismissSuggestion,
} from '../../models/editor-state'
import { CanvasStage } from '../editor/CanvasStage'
import { WatermarkInput } from '../editor/WatermarkInput'
import { SuggestionList } from '../editor/SuggestionList'
import type { Side, DetectedField, WatermarkState } from '../../models/types'
import { DEFAULT_MANUAL_BAR_RECT } from '../../models/constants'

interface ObfuscateStepProps {
  side: Side
  /**
   * The "Reverso" switch lives here (settings row) but decides the FOOTER
   * "Siguiente" route: ON advances into the back pass, OFF finishes
   * front-only. The wizard owns both ends — the step only reports toggles.
   */
  includeBack: boolean
  onIncludeBackChange: (include: boolean) => void
  /** The switch only makes sense on front-obfuscate with the back pending. */
  showIncludeBack: boolean
}

/**
 * Product decision (2026-12-29): the OCR suggestions card stays out of the
 * step for now. Flip to true to bring it back — the list, the accept/dismiss
 * actions and their tests are all kept.
 */
const SHOW_OCR_SUGGESTIONS = false

/** Hidden for now (product decision, 2026-12-29): the high-accuracy opt-in.
 * The handler and its warning flow are kept intact. */
const SHOW_HIGH_ACCURACY = false

/**
 * Obfuscate step: the old Editor's internals restyled for the wizard (plan
 * Task 14). No side tabs (the wizard owns the side), no export button (the
 * final step exports), no side-missing placeholder (the wizard never lands
 * here without a corrected side — the guard renders nothing instead).
 *
 * Supersedes src/features/editor/Editor.tsx (deleted in Task 20).
 */
export function ObfuscateStep(props: ObfuscateStepProps): JSX.Element {
  const t = useT()
  const state = useEditorState()
  const [selectedBarId, setSelectedBarId] = createSignal<string | null>(null)

  const crop = () => state.corrected()[props.side]
  const sideBars = () => state.bars()[props.side]
  const sideBw = () => state.bw()[props.side]
  const sideWatermark = () => state.watermark()[props.side]
  const sideSuggestions = () => state.suggestions()[props.side]

  function handleAddOrRemoveBar() {
    const selected = selectedBarId()
    if (selected) {
      removeBar(props.side, selected)
      setSelectedBarId(null)
      return
    }
    addManualBar(props.side, DEFAULT_MANUAL_BAR_RECT)
  }

  function handleHighAccuracyToggle(e: Event) {
    const input = e.currentTarget as HTMLInputElement
    if (!input.checked) {
      setHighAccuracy(false)
      return
    }
    if (window.confirm(t('editor.highAccuracyWarning'))) {
      setHighAccuracy(true)
    } else {
      // Declined: Solid won't rewrite `checked` (the signal never changed),
      // so snap the DOM back to match state — the checkbox must not lie.
      input.checked = false
    }
  }

  return (
    <div class="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <Show when={state.processing() || state.ocrBusy()}>
        <div class="alert alert-info flex-col items-stretch gap-2" role="status">
          <div class="flex items-baseline justify-between gap-3">
            <span>
              {state.ocrBusy() && state.ocrStage()
                ? t(`editor.ocrStage.${state.ocrStage()}`)
                : t('editor.processing')}
            </span>
            <Show when={state.ocrBusy() && state.ocrProgress() !== null}>
              <span class="shrink-0 tabular-nums">{state.ocrProgress()}%</span>
            </Show>
          </div>
          <Show when={state.ocrBusy() && state.ocrProgress() !== null}>
            <div
              class="h-2 overflow-hidden rounded-full bg-black/10 dark:bg-white/15"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={state.ocrProgress() ?? 0}
            >
              <div
                class="h-full rounded-full bg-primary transition-[width] duration-200"
                style={{ width: `${state.ocrProgress()}%` }}
              />
            </div>
          </Show>
        </div>
      </Show>

      <Show when={state.error()}>
        {(key) => (
          <div class="alert alert-error justify-between" role="alert">
            <span class="text-sm">{t(key())}</span>
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              onClick={() => state.clearError()}
            >
              {t('editor.dismissError')}
            </button>
          </div>
        )}
      </Show>

      <Show when={crop()}>
        {/* Canvas stage */}
        <CanvasStage
          crop={crop()}
          bars={sideBars()}
          bw={sideBw()}
          watermark={sideWatermark()}
          selectedBarId={selectedBarId()}
          onBarSelect={setSelectedBarId}
          onBarMove={(id, rect) => moveBar(props.side, id, rect)}
          onBarRemove={(id) => removeBar(props.side, id)}
          onWatermarkPatch={(patch: Partial<WatermarkState>) =>
            patchWatermark(props.side, patch)
          }
        />

        {/* Suggestions — hidden for now (SHOW_OCR_SUGGESTIONS); the list and
            its actions are kept for a possible re-show. */}
        <Show when={SHOW_OCR_SUGGESTIONS && sideSuggestions().length > 0}>
          <SuggestionList
            suggestions={sideSuggestions()}
            onAccept={(field: DetectedField) => acceptSuggestion(field)}
            onDismiss={(id: string) => dismissSuggestion(props.side, id)}
          />
        </Show>

        {/* Watermark input */}
        <WatermarkInput
          value={sideWatermark().text}
          fontSize={sideWatermark().fontSize}
          onChange={(text: string) => setWatermarkText(props.side, text)}
          onFontSizeBump={(dir: 1 | -1) => bumpWatermarkFontSize(props.side, dir)}
        />

        {/* Bar controls */}
        <div class="flex gap-2">
          <button
            type="button"
            class={`btn flex-1 ${selectedBarId() ? 'btn-outline border-red-500 text-red-600 dark:border-red-500 dark:text-red-400' : 'btn-soft'}`}
            onClick={handleAddOrRemoveBar}
          >
            {selectedBarId() ? t('editor.removeBar') : t('editor.addBar')}
          </button>
          <button
            type="button"
            class="btn btn-soft flex-1"
            onClick={() => resetDefaults(props.side)}
          >
            {t('editor.resetDefaults')}
          </button>
        </div>

        {/* Settings row — wraps on narrow screens instead of overflowing. */}
        <div class="card flex flex-wrap items-center gap-4 border border-hairline-light bg-surface-soft p-3 dark:border-hairline-dark dark:bg-surface-elevated">
          <label class="flex min-h-[44px] cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              class="toggle"
              checked={sideBw()}
              onChange={(e) => state.setSideBw(props.side, e.currentTarget.checked)}
            />
            <span class="text-sm">{t('editor.bw')}</span>
          </label>
          <Show when={props.showIncludeBack}>
            <label class="flex min-h-[44px] cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                class="toggle"
                checked={props.includeBack}
                onChange={(e) => props.onIncludeBackChange(e.currentTarget.checked)}
              />
              <span class="text-sm">{t('wizard.includeBack')}</span>
            </label>
          </Show>
          <Show when={SHOW_HIGH_ACCURACY}>
            <label class="flex min-h-[44px] cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                class="toggle"
                checked={state.settings().highAccuracy}
                onChange={handleHighAccuracyToggle}
              />
              <span class="text-sm">{t('editor.highAccuracy')}</span>
            </label>
          </Show>
        </div>
      </Show>
    </div>
  )
}