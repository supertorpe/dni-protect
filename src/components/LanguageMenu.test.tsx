import { describe, expect, it, beforeEach } from 'vitest'
import { render } from '@solidjs/testing-library'
import { LanguageMenu } from './LanguageMenu'
import { useSettings } from '../models/settings'
import { SETTINGS_KEY } from '../models/settings'

describe('LanguageMenu', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('opens on trigger click and closes on Escape', () => {
    const { container } = render(() => <LanguageMenu />)
    const trigger = container.querySelector('[data-testid="language-trigger"]') as HTMLButtonElement

    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    trigger.click()
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(container.querySelector('[role="menu"]')).not.toBeNull()

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('[role="menu"]')).toBeNull()
  })

  it('closes on an outside click', () => {
    const { container } = render(() => <LanguageMenu />)
    const trigger = container.querySelector('[data-testid="language-trigger"]') as HTMLButtonElement
    trigger.click()
    expect(trigger.getAttribute('aria-expanded')).toBe('true')

    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })

  it('selecting an item sets the locale, closes the menu, and marks the choice', () => {
    const { container } = render(() => <LanguageMenu />)
    const trigger = container.querySelector('[data-testid="language-trigger"]') as HTMLButtonElement
    trigger.click()

    const galician = container.querySelector('[data-locale="gl"]') as HTMLButtonElement
    galician.click()

    const { settings } = useSettings()
    expect(settings().locale).toBe('gl')
    // Persisted, not just in-memory.
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}').locale).toBe('gl')
    // Menu closed after selection.
    expect(trigger.getAttribute('aria-expanded')).toBe('false')

    // Reopen: the selected item is marked and carries its flag class.
    trigger.click()
    const reopened = container.querySelector('[data-locale="gl"]') as HTMLButtonElement
    expect(reopened.getAttribute('aria-checked')).toBe('true')
    expect(reopened.querySelector('.fi.fi-es-ga')).not.toBeNull()
    // The unselected default is not marked.
    const spanish = container.querySelector('[data-locale="es"]') as HTMLButtonElement
    expect(spanish.getAttribute('aria-checked')).toBe('false')
  })

  it('offers exactly the four dni-protect locales', () => {
    const { container } = render(() => <LanguageMenu />)
    ;(container.querySelector('[data-testid="language-trigger"]') as HTMLButtonElement).click()
    const items = container.querySelectorAll('[role="menuitemradio"]')
    expect(items).toHaveLength(4)
    expect([...items].map((el) => el.getAttribute('data-locale'))).toEqual(['es', 'ca', 'eu', 'gl'])
  })
})