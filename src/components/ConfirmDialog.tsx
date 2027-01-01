import { Show, type JSX } from 'solid-js'
import { useT } from '../i18n'

interface ConfirmDialogProps {
  open: boolean
  title: string
  message: string
  confirmLabel: string
  cancelLabel?: string
  /** Defaults to the destructive (error) style; pass false for primary. */
  danger?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/**
 * Confirmation overlay (port of docura's ConfirmDialog, token-palette adapted).
 * The host dialog/wizard owns focus management; this component renders a
 * modal overlay with backdrop-click and Escape cancel paths.
 */
export function ConfirmDialog(props: ConfirmDialogProps): JSX.Element {
  const t = useT()

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return
    // Review I7: ConfirmDialog is a plain overlay rendered INSIDE the host
    // native <dialog>. Left unsuppressed, the same Escape keypress would
    // ALSO raise the dialog's native `cancel` event, whose handler would
    // re-arm the confirm we just closed (Escape could never dismiss, and
    // the retake confirm would morph into the close confirm). A keydown
    // whose default is prevented does not trigger the dialog's close
    // request, and stopPropagation keeps any ancestor Escape handler from
    // double-reacting. Verified in Chromium: preventDefault on the Escape
    // keydown suppresses the native `cancel` event.
    event.preventDefault()
    event.stopPropagation()
    props.onCancel()
  }

  return (
    <Show when={props.open}>
      <div
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        tabIndex={-1}
        onClick={(event) => {
          if (event.target === event.currentTarget) props.onCancel()
        }}
        onKeyDown={onKeyDown}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={props.title}
          class="w-full max-w-md rounded-[20px] border border-hairline-light bg-white p-5 shadow-2xl dark:border-hairline-dark dark:bg-surface-elevated"
        >
          <h2 class="text-base font-semibold text-ink dark:text-on-dark">{props.title}</h2>
          <p class="mt-2 text-sm text-mute dark:text-on-dark-mute">{props.message}</p>
          <div class="mt-5 flex flex-wrap justify-end gap-2">
            <button type="button" class="btn btn-outline" onClick={props.onCancel}>
              {props.cancelLabel ?? t('nav.close')}
            </button>
            <button
              type="button"
              class={props.danger === false ? 'btn btn-primary' : 'btn btn-error'}
              onClick={props.onConfirm}
            >
              {props.confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </Show>
  )
}