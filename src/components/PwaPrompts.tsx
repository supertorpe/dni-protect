import { createSignal, onCleanup, onMount, Show } from 'solid-js'
import type { JSX } from 'solid-js'
import { useRegisterSW } from 'virtual:pwa-register/solid'
import { useT } from '../i18n'
import { safeGetItem, safeSetItem } from '../lib/storage'

const INSTALL_DISMISSED_KEY = 'dni-protect.pwa.installDismissed'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

function wasInstallDismissed(): boolean {
  return safeGetItem(INSTALL_DISMISSED_KEY) === '1'
}

export default function PwaPrompts(): JSX.Element {
  const t = useT()
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({ immediate: true })

  const [installEvent, setInstallEvent] = createSignal<BeforeInstallPromptEvent | null>(null)
  const [installDismissed, setInstallDismissed] = createSignal(wasInstallDismissed())
  const [updating, setUpdating] = createSignal(false)

  const showInstall = (): boolean =>
    installEvent() !== null && !installDismissed() && !isStandalone()

  onMount(() => {
    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault()
      setInstallEvent(event as BeforeInstallPromptEvent)
    }
    const onInstalled = () => {
      setInstallEvent(null)
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt)
    window.addEventListener('appinstalled', onInstalled)
    onCleanup(() => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    })
  })

  async function handleInstall(): Promise<void> {
    const event = installEvent()
    if (!event) return
    try {
      await event.prompt()
      await event.userChoice
    } catch (err) {
      console.error('Install prompt failed:', err)
    } finally {
      setInstallEvent(null)
    }
  }

  function handleInstallDismiss(): void {
    safeSetItem(INSTALL_DISMISSED_KEY, '1')
    setInstallDismissed(true)
    setInstallEvent(null)
  }

  async function handleUpdate(): Promise<void> {
    setUpdating(true)
    try {
      await updateServiceWorker(true)
    } catch (err) {
      console.error('Service worker update failed:', err)
    } finally {
      setUpdating(false)
    }
  }

  function handleUpdateLater(): void {
    setNeedRefresh(false)
  }

  function onDialogKeyDown(event: KeyboardEvent, onCancel: () => void): void {
    if (event.key === 'Escape') onCancel()
  }

  // Move focus to the element as soon as it mounts (ref callback runs on
  // mount), so screen-reader/keyboard users land inside the dialog or update
  // bar when it appears. A full focus trap is overkill for these small
  // surfaces; Escape-dismiss plus focus-on-mount covers the a11y need.
  function focusOnMount(el: HTMLElement | undefined): void {
    el?.focus()
  }

  return (
    <>
      <Show when={showInstall()}>
        <div
          class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          tabIndex={-1}
          data-testid="pwa-install-dialog"
          onClick={(event) => {
            if (event.target === event.currentTarget) handleInstallDismiss()
          }}
          onKeyDown={(event) => onDialogKeyDown(event, handleInstallDismiss)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('pwa.install')}
            class="w-full max-w-md rounded-[20px] border border-[#e2e2e7] bg-white p-5 shadow-2xl dark:border-[rgba(255,255,255,0.12)] dark:bg-[#16181a]"
          >
            <h2 class="text-base font-semibold text-[#191c1f] dark:text-white">{t('pwa.install')}</h2>
            <div class="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                class="btn btn-outline min-h-[44px]"
                onClick={handleInstallDismiss}
              >
                {t('pwa.later')}
              </button>
              <button
                type="button"
                ref={focusOnMount}
                class="btn btn-primary min-h-[44px]"
                onClick={() => void handleInstall()}
              >
                {t('pwa.install')}
              </button>
            </div>
          </div>
        </div>
      </Show>

      <Show when={needRefresh()}>
        <div
          class="fixed bottom-0 left-0 right-0 z-50 border-t border-[#e2e2e7] bg-white p-4 text-[#191c1f] shadow-lg dark:border-[rgba(255,255,255,0.12)] dark:bg-[#16181a] dark:text-white"
          data-testid="pwa-update-bar"
        >
          <div class="mx-auto flex max-w-md flex-wrap items-center justify-between gap-3">
            <p class="min-w-0 flex-1 text-sm">{t('pwa.update')}</p>
            <div class="flex shrink-0 gap-2">
              <button
                type="button"
                class="btn btn-outline min-h-[36px] text-sm"
                onClick={handleUpdateLater}
                disabled={updating()}
              >
                {t('pwa.later')}
              </button>
              <button
                type="button"
                ref={focusOnMount}
                class="btn btn-primary min-h-[36px] text-sm"
                onClick={() => void handleUpdate()}
                disabled={updating()}
              >
                {t('pwa.updateAction')}
              </button>
            </div>
          </div>
        </div>
      </Show>
    </>
  )
}