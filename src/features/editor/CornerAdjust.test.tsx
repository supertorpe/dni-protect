import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render } from '@solidjs/testing-library'
import { setLocale } from '../../i18n'

// scanic's createCornerEditor needs a real canvas layer (jsdom has no 2D
// context), so mock it with an instance that records calls. That lets us pin
// the component's lifecycle contract: unmount must DESTROY the editor, never
// cancel — scanic's cancel() invokes the onCancel callback, which would send
// the user back to capture even after a successful confirm commit.
const mocks = vi.hoisted(() => {
  const editorInstance = {
    getCorners: vi.fn(),
    setCorners: vi.fn(),
    reset: vi.fn(),
    nudge: vi.fn(),
    refreshTheme: vi.fn(),
    confirm: vi.fn(),
    cancel: vi.fn(),
    destroy: vi.fn(),
  }
  const createCornerEditor = vi.fn((_options: CornerEditorOptions) => editorInstance)
  return { editorInstance, createCornerEditor }
})

vi.mock('scanic', () => ({
  createCornerEditor: mocks.createCornerEditor,
}))

import { CornerAdjust } from './CornerAdjust'
import type { CornerPoints, CornerEditorOptions } from 'scanic'

const CORNERS: CornerPoints = {
  topLeft: { x: 0, y: 0 },
  topRight: { x: 100, y: 0 },
  bottomRight: { x: 100, y: 60 },
  bottomLeft: { x: 0, y: 60 },
}

function setup() {
  const onConfirm = vi.fn()
  const onCancel = vi.fn()
  const onEditorReady = vi.fn()
  const image = document.createElement('canvas')
  const { unmount } = render(() => (
    <CornerAdjust
      image={image}
      onConfirm={onConfirm}
      onCancel={onCancel}
      onEditorReady={onEditorReady}
    />
  ))
  return { unmount, onConfirm, onCancel, onEditorReady }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('CornerAdjust editor lifecycle', () => {
  it('creates the scanic editor without its own cancel/apply buttons', () => {
    setup()

    expect(mocks.createCornerEditor).toHaveBeenCalledTimes(1)
    const options = mocks.createCornerEditor.mock.calls[0][0]
    // The accept action lives in the wizard footer ("Siguiente"), driven
    // through the lifted instance's confirm() — scanic's toolbar apply would
    // duplicate it. Toolbar cancel would duplicate the wizard's navigation.
    expect(options.toolbar?.cancel).toBe(false)
    expect(options.toolbar?.apply).toBe(false)
    // Reset stays in the toolbar (it is not a navigation action).
    expect(options.toolbar?.reset).toBe(true)
  })

  it('renders no button row of its own', () => {
    const { container } = renderNoEditor()
    // The component is now just the scanic container — the old
    // Repetir/Reintentar row is gone (the footer owns navigation).
    expect(container.querySelectorAll('button')).toHaveLength(0)
  })

  it('destroys the editor on unmount, never cancels it', () => {
    const { unmount } = setup()

    unmount()

    // cancel() fires scanic's onCancel callback → the wizard's retake flow →
    // the user lands back on capture after a legit confirm commit.
    expect(mocks.editorInstance.destroy).toHaveBeenCalledTimes(1)
    expect(mocks.editorInstance.cancel).not.toHaveBeenCalled()
  })

  it('lifts the editor instance for the footer, then reports null on teardown', () => {
    const { unmount, onEditorReady } = setup()

    // Created → the parent gets the instance (footer "Siguiente" calls
    // confirm() on it).
    expect(onEditorReady).toHaveBeenNthCalledWith(1, mocks.editorInstance)
    // The component renders no buttons: confirm() is only reachable through
    // the lifted reference.
    expect(onEditorReady).toHaveBeenCalledTimes(1)

    unmount()

    expect(onEditorReady).toHaveBeenNthCalledWith(2, null)
    expect(onEditorReady).toHaveBeenCalledTimes(2)
  })

  it('forwards scanic confirmations to onConfirm', () => {
    const { onConfirm } = setup()

    const options = mocks.createCornerEditor.mock.calls[0][0]
    options.onConfirm?.(CORNERS)

    expect(onConfirm).toHaveBeenCalledWith(CORNERS)
  })

  it('destroys the previous editor when the effect re-runs (locale change)', () => {
    // F-33: the creation effect tracks activeLocale() — the toolbar labels
    // call t(...) inside the effect body. A re-run must destroy the
    // previous instance before building the new one, or editors stack up —
    // DOM, listeners and ResizeObserver leak. The outer onCleanup only
    // ever saw the latest instance.
    const order: string[] = []
    const makeInstance = (name: string) => ({
      getCorners: vi.fn(),
      setCorners: vi.fn(),
      reset: vi.fn(),
      nudge: vi.fn(),
      refreshTheme: vi.fn(),
      confirm: vi.fn(),
      cancel: vi.fn(),
      destroy: vi.fn(() => order.push(name)),
    })
    const first = makeInstance('first')
    const second = makeInstance('second')
    mocks.createCornerEditor
      .mockReturnValueOnce(first as unknown as typeof mocks.editorInstance)
      .mockReturnValueOnce(second as unknown as typeof mocks.editorInstance)

    const image = document.createElement('canvas')
    const onEditorReady = vi.fn()
    const { unmount } = render(() => (
      <CornerAdjust
        image={image}
        onConfirm={() => {}}
        onCancel={() => {}}
        onEditorReady={onEditorReady}
      />
    ))

    expect(mocks.createCornerEditor).toHaveBeenCalledTimes(1)

    setLocale('eu')

    // Re-run happened: the FIRST instance was destroyed before the second
    // was created (cleanup runs before the effect body re-executes).
    expect(order).toEqual(['first'])
    expect(mocks.createCornerEditor).toHaveBeenCalledTimes(2)

    unmount()

    // Unmount destroys the (latest) instance — and only that one.
    expect(order).toEqual(['first', 'second'])

    // The lifted reference never dangles: the old instance was reported
    // null before the new one arrived, and the last one nulls on unmount.
    const calls = onEditorReady.mock.calls.map((c) => (c[0] === null ? 'null' : 'editor'))
    expect(calls).toEqual(['editor', 'null', 'editor', 'null'])

    // Restore the default locale for the remaining tests in this file.
    setLocale('es')
  })
})

// A render variant that does not assert on the scanic mock (for the
// "no button row" structural check).
function renderNoEditor() {
  const image = document.createElement('canvas')
  return render(() => (
    <CornerAdjust image={image} onConfirm={() => {}} onCancel={() => {}} />
  ))
}