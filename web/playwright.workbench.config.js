import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: './e2e', testMatch: 'evidence-workbench.spec.js', fullyParallel: false, workers: 1,
  timeout: 60000, expect: { timeout: 15000 }, outputDir: './test-results/workbench', reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:4317', channel: 'msedge', headless: true, trace: 'retain-on-failure' },
  globalTeardown: './e2e/workbench-teardown.js',
  webServer: { command: 'node --no-warnings ../server/scripts/workbench-e2e-server.js', url: 'http://127.0.0.1:4317', timeout: 180000, reuseExistingServer: false },
  projects: [{ name: 'desktop', use: { viewport: { width: 1440, height: 1000 } } }, { name: 'phone', use: { viewport: { width: 390, height: 844 } } }],
})
