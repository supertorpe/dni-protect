import type { BrowserContext, Page } from '@playwright/test'

export const MARKER = 'XYZZY'
export const MODEL_HOSTS = ['paddle-model-ecology.bj.bcebos.com', 'huggingface.co']

export interface ObservedRequest {
  url: string
  method: string
  postData: string | null
}

/** Context-level capture: fires for every request the context makes. */
export function observeRequests(context: BrowserContext): ObservedRequest[] {
  const seen: ObservedRequest[] = []
  context.on('request', (r) => {
    seen.push({ url: r.url(), method: r.method(), postData: r.postData() })
  })
  return seen
}

/**
 * Drive the full wizard (import → detect → obfuscate → export PNG) and
 * resolve to the download's suggested filename. Spanish UI strings are
 * deterministic: detectLocale() falls back to 'es' under en-US headless.
 */
export async function runFullFlow(page: Page, fixturePath: string): Promise<string> {
  await page.goto('/')
  await page.getByRole('button', { name: 'Empezar' }).click()
  await page.locator('input[type=file]').setInputFiles(fixturePath)
  await page.getByRole('heading', { name: 'Detectar' }).waitFor()
  await page.getByRole('button', { name: 'Siguiente' }).click()
  await page.getByRole('heading', { name: 'Ofuscar' }).waitFor()
  await page.getByRole('checkbox', { name: 'Reverso' }).uncheck()
  await page.getByRole('button', { name: 'Siguiente' }).click()
  await page.getByRole('heading', { name: 'Compartir' }).waitFor()
  await page.getByRole('button', { name: 'Exportar' }).click()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: 'Descargar PNG (anverso)' }).click(),
  ])
  return download.suggestedFilename()
}
