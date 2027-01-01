import { Show } from 'solid-js'
import { useT } from '../../i18n'
import { WATERMARK_FONT_MIN, WATERMARK_FONT_MAX } from '../../models/constants'

interface WatermarkInputProps {
  value: string
  onChange: (text: string) => void
  onFontSizeBump?: (dir: 1 | -1) => void
  /** Current font size (fraction of canvas width) — drives the A−/A+ disabled state. */
  fontSize?: number
}

export function WatermarkInput(props: WatermarkInputProps) {
  const t = useT()
  const fontSize = () => props.fontSize ?? 0.045

  return (
    <div class="flex flex-col gap-2">
      <label class="text-sm font-medium text-gray-700">{t('editor.watermark')}</label>
      <div class="flex items-center gap-2">
        {/* min-w-0 lets the input shrink below its intrinsic width — without
            it the A−/A+ pair is pushed outside the viewport on narrow phones. */}
        <input
          type="text"
          class="min-w-0 flex-1 px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
          placeholder={t('editor.watermarkPlaceholder')}
          value={props.value}
          onInput={(e) => props.onChange(e.currentTarget.value)}
        />
        <Show when={props.onFontSizeBump}>
          <button
            type="button"
            class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-gray-300 text-sm font-semibold hover:bg-gray-100 disabled:opacity-40"
            aria-label={t('editor.watermarkFontDecrease')}
            disabled={fontSize() <= WATERMARK_FONT_MIN}
            onClick={() => props.onFontSizeBump!(-1)}
          >
            A−
          </button>
          <button
            type="button"
            class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-gray-300 text-base font-semibold hover:bg-gray-100 disabled:opacity-40"
            aria-label={t('editor.watermarkFontIncrease')}
            disabled={fontSize() >= WATERMARK_FONT_MAX}
            onClick={() => props.onFontSizeBump!(1)}
          >
            A+
          </button>
        </Show>
      </div>
    </div>
  )
}