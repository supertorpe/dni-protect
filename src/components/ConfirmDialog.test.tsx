import { describe, expect, it, vi } from 'vitest'
import { render, fireEvent, screen } from '@solidjs/testing-library'
import { ConfirmDialog } from './ConfirmDialog'

function baseProps(overrides: Partial<Parameters<typeof ConfirmDialog>[0]> = {}) {
  return {
    open: true,
    title: 'Título',
    message: 'Mensaje de prueba.',
    confirmLabel: 'Confirmar',
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  }
}

describe('ConfirmDialog', () => {
  it('renders nothing when closed', () => {
    const { container } = render(() => <ConfirmDialog {...baseProps({ open: false })} />)
    expect(container.innerHTML).toBe('')
  })

  it('renders title and message when open', () => {
    render(() => <ConfirmDialog {...baseProps()} />)
    expect(screen.getByText('Título')).toBeTruthy()
    expect(screen.getByText('Mensaje de prueba.')).toBeTruthy()
  })

  it('confirm and cancel buttons fire their callbacks', () => {
    const props = baseProps({ cancelLabel: 'Cancelar' })
    render(() => <ConfirmDialog {...props} />)

    fireEvent.click(screen.getByText('Confirmar'))
    expect(props.onConfirm).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByText('Cancelar'))
    expect(props.onCancel).toHaveBeenCalledTimes(1)
  })

  it('cancelLabel defaults to nav.close ("Cerrar")', () => {
    render(() => <ConfirmDialog {...baseProps({ cancelLabel: undefined })} />)
    expect(screen.getByText('Cerrar')).toBeTruthy()
  })

  it('backdrop click cancels; clicking the card does not', () => {
    const props = baseProps()
    const { container } = render(() => <ConfirmDialog {...props} />)

    const backdrop = container.querySelector('[role="dialog"]')!.parentElement as HTMLElement
    // Click inside the card first — must NOT cancel.
    fireEvent.click(screen.getByText('Título'))
    expect(props.onCancel).not.toHaveBeenCalled()

    fireEvent.click(backdrop)
    expect(props.onCancel).toHaveBeenCalledTimes(1)
  })

  it('Escape cancels', () => {
    const props = baseProps()
    const { container } = render(() => <ConfirmDialog {...props} />)
    const backdrop = container.querySelector('[role="dialog"]')!.parentElement as HTMLElement

    fireEvent.keyDown(backdrop, { key: 'Escape' })
    expect(props.onCancel).toHaveBeenCalledTimes(1)
  })

  it('Escape cancels and consumes the keydown so the host dialog does not double-react (review I7)', () => {
    // ConfirmDialog is an overlay rendered INSIDE the host native <dialog>.
    // An unsuppressed Escape would ALSO raise the dialog's native `cancel`
    // event, re-arming the confirm we just closed (Escape could never
    // dismiss). preventDefault on the keydown suppresses that native cancel
    // — verified in Chromium at both element and document listener levels.
    // jsdom never fires the native cancel, so defaultPrevented is the
    // testable proxy for the suppression.
    const props = baseProps()
    const { container } = render(() => <ConfirmDialog {...props} />)
    const backdrop = container.querySelector('[role="dialog"]')!.parentElement as HTMLElement

    const event = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    })
    backdrop.dispatchEvent(event)

    expect(props.onCancel).toHaveBeenCalledTimes(1)
    expect(event.defaultPrevented).toBe(true)
  })

  it('non-Escape keys are not consumed', () => {
    const props = baseProps()
    const { container } = render(() => <ConfirmDialog {...props} />)
    const backdrop = container.querySelector('[role="dialog"]')!.parentElement as HTMLElement

    const event = new KeyboardEvent('keydown', {
      key: 'a',
      bubbles: true,
      cancelable: true,
    })
    backdrop.dispatchEvent(event)

    expect(props.onCancel).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  it('danger defaults to the error style; danger=false opts into primary', () => {
    const { unmount } = render(() => <ConfirmDialog {...baseProps()} />)
    const confirmBtn = screen.getByText('Confirmar').closest('button')!
    expect(confirmBtn.className).toContain('btn-error')
    unmount()

    render(() => <ConfirmDialog {...baseProps({ danger: false })} />)
    const primaryBtn = screen.getByText('Confirmar').closest('button')!
    expect(primaryBtn.className).toContain('btn-primary')
  })

  it('dialog semantics: role=dialog, aria-modal, labelled by the title', () => {
    render(() => <ConfirmDialog {...baseProps()} />)
    const dialog = screen.getByRole('dialog')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.getAttribute('aria-label')).toBe('Título')
  })
})