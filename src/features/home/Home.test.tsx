import { describe, expect, it, vi } from 'vitest'
import { render, fireEvent } from '@solidjs/testing-library'

// Home no longer owns the locale switcher (LanguageMenu in the Topbar does);
// the start button is the only control.
const h = vi.hoisted(() => ({ onStart: vi.fn() }))

import { Home } from './Home'

describe('Home', () => {
  it('renders the hero, privacy note and the start button', () => {
    const { container } = render(() => <Home onStart={h.onStart} />)
    expect(container.querySelector('h1')?.textContent).toBe('DNI Protect')
    expect(container.textContent).toContain('Todo se procesa en tu dispositivo')
    expect(container.querySelectorAll('button')).toHaveLength(1)
  })

  it('the start button fires onStart', () => {
    const { container } = render(() => <Home onStart={h.onStart} />)
    fireEvent.click(container.querySelector('button')!)
    expect(h.onStart).toHaveBeenCalledTimes(1)
  })

  it('has no locale buttons (LanguageMenu owns switching)', () => {
    const { container } = render(() => <Home onStart={h.onStart} />)
    const labels = Array.from(container.querySelectorAll('button')).map((b) =>
      b.textContent?.trim(),
    )
    expect(labels).not.toContain('ES')
    expect(labels).not.toContain('CA')
    expect(labels).not.toContain('GL')
    expect(labels).not.toContain('EU')
  })
})