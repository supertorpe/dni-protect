import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@solidjs/testing-library'

const sw = vi.hoisted(() => ({
  updateServiceWorker: vi.fn(),
  needRefreshValue: true,
}))

vi.mock('virtual:pwa-register/solid', () => ({
  useRegisterSW: () => ({
    needRefresh: [() => sw.needRefreshValue, () => {}],
    updateServiceWorker: sw.updateServiceWorker,
  }),
}))

import PwaPrompts from './PwaPrompts'

beforeEach(() => {
  sw.needRefreshValue = true
  sw.updateServiceWorker.mockReset()
  localStorage.clear()
  // jsdom has no matchMedia; isStandalone() reads it during render.
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({
      matches: false,
      media: '',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('PwaPrompts', () => {
  it('re-enables the update buttons when the service-worker update rejects', async () => {
    sw.updateServiceWorker.mockRejectedValue(new Error('sw update exploded'))

    render(() => <PwaPrompts />)
    const updateButton = screen.getByRole('button', { name: 'Actualizar' }) as HTMLButtonElement
    expect(updateButton.disabled).toBe(false)

    fireEvent.click(updateButton)

    await vi.waitFor(() => {
      expect(updateButton.disabled).toBe(false)
    })
    expect(sw.updateServiceWorker).toHaveBeenCalledWith(true)
  })

  it('update bar uses theme-aware surfaces so btn-outline stays readable', () => {
    // btn-outline colors itself from --color-on-base (dark in light theme);
    // a hardcoded dark bar made the "later" button black-on-black in light
    // theme. The bar must follow the theme like the install dialog does.
    render(() => <PwaPrompts />)
    const bar = screen.getByTestId('pwa-update-bar')
    expect(bar.className).toContain('bg-white')
    expect(bar.className).toContain('text-[#191c1f]')
    expect(bar.className).toContain('dark:bg-[#16181a]')
    expect(bar.className).toContain('dark:text-white')
    expect(bar.className).not.toContain('bg-[#191c1f]')
  })

  it('clears the install prompt when prompt() rejects', async () => {
    render(() => <PwaPrompts />)

    const event = new Event('beforeinstallprompt', { cancelable: true })
    Object.assign(event, {
      prompt: vi.fn().mockRejectedValue(new Error('prompt exploded')),
      userChoice: Promise.resolve({ outcome: 'dismissed', platform: 'web' }),
    })
    window.dispatchEvent(event)

    const dialog = await screen.findByTestId('pwa-install-dialog')
    fireEvent.click(screen.getByRole('button', { name: 'Instalar la app' }))

    await vi.waitFor(() => {
      expect(screen.queryByTestId('pwa-install-dialog')).toBeNull()
    })
    expect(dialog).toBeTruthy()
  })
})
