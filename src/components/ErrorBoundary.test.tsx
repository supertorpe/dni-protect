import { describe, expect, it, vi } from 'vitest'
import { render } from '@solidjs/testing-library'
import { ErrorBoundary } from './ErrorBoundary'
import { es } from '../i18n/es'

function Throwing(): never {
  throw new Error('render boom')
}

describe('ErrorBoundary', () => {
  it('shows a localized fallback with a reload action when a child throws', () => {
    const { container } = render(() => (
      <ErrorBoundary>
        <Throwing />
      </ErrorBoundary>
    ))

    // The app has no telemetry: the UI is the only error surface, so a
    // render throw must not blank it.
    expect(container.textContent).toContain(es['error.boundary'])
    expect(container.querySelector('[role="alert"]')).not.toBeNull()
    expect(container.textContent).toContain(es['error.boundaryReload'])
  })

  it('logs the thrown error so a render crash is diagnosable', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    render(() => (
      <ErrorBoundary>
        <Throwing />
      </ErrorBoundary>
    ))

    // The app must log its own catch, not rely on Solid's dev-only
    // console.error (absent in the production build): require the
    // boundary's prefixed call carrying the thrown error.
    expect(
      errorSpy.mock.calls.some(
        (call) =>
          call[0] === 'ErrorBoundary caught error:' &&
          call.some((arg) => String((arg as Error)?.message ?? arg).includes('render boom')),
      ),
    ).toBe(true)
    errorSpy.mockRestore()
  })

  it('renders children normally when nothing throws', () => {
    const { container } = render(() => (
      <ErrorBoundary>
        <p>healthy child</p>
      </ErrorBoundary>
    ))

    expect(container.textContent).toContain('healthy child')
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })
})