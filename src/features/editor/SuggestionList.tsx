import { For } from 'solid-js'
import type { DetectedField } from '../../models/types'
import { useT } from '../../i18n'

interface SuggestionListProps {
  suggestions: DetectedField[]
  onAccept: (field: DetectedField) => void
  onDismiss: (id: string) => void
}

export function SuggestionList(props: SuggestionListProps) {
  const t = useT()

  if (props.suggestions.length === 0) return null

  return (
    <div class="flex flex-col gap-2 p-4 bg-blue-50 rounded-lg">
      <h3 class="text-sm font-semibold text-gray-900">{t('editor.suggestions')}</h3>
      <For each={props.suggestions}>
        {(field) => (
          <div class="flex items-center justify-between gap-2 p-2 bg-white rounded border border-gray-200">
            <div class="flex-1 min-w-0">
              <p class="text-sm font-medium text-gray-900 truncate">{field.label}</p>
              <p class="text-xs text-gray-600 truncate">{field.text}</p>
            </div>
            <div class="flex gap-1">
              <button
                type="button"
                class="min-h-[44px] px-4 text-sm font-medium text-white bg-green-600 rounded hover:bg-green-700"
                onClick={() => props.onAccept(field)}
              >
                {t('editor.accept')}
              </button>
              <button
                type="button"
                class="min-h-[44px] px-4 text-sm font-medium text-gray-700 bg-gray-200 rounded hover:bg-gray-300"
                onClick={() => props.onDismiss(field.id)}
              >
                {t('editor.dismiss')}
              </button>
            </div>
          </div>
        )}
      </For>
    </div>
  )
}