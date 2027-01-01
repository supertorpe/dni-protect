import { ErrorBoundary as SolidErrorBoundary } from 'solid-js'
import type { JSX } from 'solid-js'
import { useT } from '../i18n'

/**
 * Application-level error boundary. A throw during rendering would otherwise
 * blank the whole step machine with only a console trace — and with no
 * telemetry, the UI is the only error surface (spec §12: privacy-first,
 * nothing leaves the device). Shows a localized explanation and a reload
 * action instead.
 */
export function ErrorBoundary(props: { children: JSX.Element }): JSX.Element {
  const t = useT()
  return (
    <SolidErrorBoundary
      fallback={(err) => {
        // Log the caught error: with no telemetry the console is the only
        // diagnostic surface, and Solid's dev-only log is absent in
        // production builds.
        console.error('ErrorBoundary caught error:', err)
        return (
          <div class="flex flex-col items-center justify-center gap-4 min-h-dvh p-6" role="alert">
            <p class="max-w-md text-center text-sm text-red-800 dark:text-red-200">{t('error.boundary')}</p>
            <button
              type="button"
              class="btn btn-primary min-h-[48px]"
              onClick={() => window.location.reload()}
            >
              {t('error.boundaryReload')}
            </button>
          </div>
        )
      }}
    >
      {props.children}
    </SolidErrorBoundary>
  )
}