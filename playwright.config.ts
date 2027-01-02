import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/privacy',
  timeout: 180_000,
  expect: { timeout: 30_000 },
  use: { baseURL: 'http://localhost:4173' },
  webServer: {
    command: 'pnpm preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
})
