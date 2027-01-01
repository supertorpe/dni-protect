import type { JSX } from 'solid-js'
import { useT } from '../../i18n'
import { Camera, IdCard } from '../../components/icons'

interface HomeProps {
  onStart: () => void
}

/**
 * Start screen (spec §5): docura-card hero + privacy note + start button.
 * Locale switching lives in the Topbar's LanguageMenu — no inline switcher.
 */
export function Home(props: HomeProps): JSX.Element {
  const t = useT()

  return (
    <div class="flex min-h-[70vh] flex-col items-center justify-center gap-6 p-6 text-center">
      <div class="flex size-16 items-center justify-center rounded-full bg-[#f4f4f4] text-[#9c2007] dark:bg-[#16181a]">
        <IdCard class="size-8" />
      </div>
      <h1 class="text-3xl font-bold">DNI Protect</h1>
      <p class="max-w-md text-sm text-[#505a63] dark:text-[rgba(255,255,255,0.72)]">
        {t('home.privacyNote')}
      </p>

      <button
        type="button"
        class="inline-flex min-h-[56px] items-center gap-2 rounded-[20px] bg-[#191c1f] px-8 text-[15px] font-semibold text-white hover:opacity-90 dark:bg-white dark:text-black"
        onClick={props.onStart}
      >
        <Camera class="size-5" />
        {t('home.start')}
      </button>
    </div>
  )
}