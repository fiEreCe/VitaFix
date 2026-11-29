import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  testMatch: 'workbench-style-hmr.spec.js',
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  outputDir: './test-results/style-hmr',
  use: { baseURL: 'http://127.0.0.1:4173', channel: 'msedge', headless: true, viewport: { width: 1568, height: 1003 } },
  webServer: process.env.NO_WEBSERVER === '1' ? undefined : {
    command: 'npm.cmd run dev -- --host 127.0.0.1 --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
  },
})
