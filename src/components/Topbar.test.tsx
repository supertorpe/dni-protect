import { describe, expect, it, beforeEach } from 'vitest'
import { render } from '@solidjs/testing-library'
import { Topbar } from './Topbar'
import { GITHUB_URL } from '../models/constants'
import { SETTINGS_KEY } from '../models/settings'
import { readFileSync } from 'node:fs'

const pkgVersion = JSON.parse(readFileSync('./package.json', 'utf8')).version as string

describe('Topbar', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
  })

  it('renders the app name and version', () => {
    const { container } = render(() => <Topbar />)
    expect(container.querySelector('[data-testid="app-name"]')?.textContent).toBe('DNI Protect')
    expect(container.querySelector('[data-testid="app-version"]')?.textContent).toBe(`v${pkgVersion}`)
  })

  it('links to the GitHub repository in a new tab', () => {
    const { container } = render(() => <Topbar />)
    const link = container.querySelector('a[aria-label="GitHub"]') as HTMLAnchorElement
    expect(link.getAttribute('href')).toBe(GITHUB_URL)
    expect(link.target).toBe('_blank')
    expect(link.rel).toContain('noopener')
    expect(link.rel).toContain('noreferrer')
  })

  it('renders the language menu trigger', () => {
    const { container } = render(() => <Topbar />)
    expect(container.querySelector('[data-testid="language-trigger"]')).not.toBeNull()
  })

  it('theme toggle reflects and flips data-theme, persisting the choice', () => {
    const { container } = render(() => <Topbar />)
    const toggle = container.querySelector('[data-testid="theme-toggle"]') as HTMLButtonElement

    // First run: no persisted settings → system pref (jsdom has no
    // matchMedia → light) → not pressed.
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect(document.documentElement.getAttribute('data-theme')).not.toBe('dark')

    toggle.click()
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(toggle.getAttribute('aria-pressed')).toBe('true')

    // The explicit toggle persists (first-run pref alone must not).
    const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}')
    expect(stored.theme).toBe('dark')

    // Toggle back.
    toggle.click()
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
  })
})