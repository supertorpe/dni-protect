import type { JSX, ParentProps } from 'solid-js'
import { Topbar } from './Topbar'
import { useT } from '../i18n'

/**
 * App shell (spec §5): skip-link + Topbar + scrollable main.
 * No footer and no wizard provider — dni-protect's wizard is mounted by App
 * (plan Task 18/20), and the flow lives full-screen in a dialog.
 */
export function Layout(props: ParentProps): JSX.Element {
  const t = useT()

  return (
    <>
      <a
        href="#main"
        class="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-neutral-900 focus:shadow"
      >
        {t('nav.skipToContent')}
      </a>
      <div class="flex min-h-dvh flex-col bg-white text-[#191c1f] dark:bg-black dark:text-white">
        <Topbar />
        <main id="main" tabindex="-1" class="min-h-0 flex-1 overflow-y-auto">
          {props.children}
        </main>
      </div>
    </>
  )
}