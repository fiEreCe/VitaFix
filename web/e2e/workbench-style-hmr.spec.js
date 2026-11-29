import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'

test('moving inline workbench styles to an external file keeps live page styling', async ({ page }) => {
  const fixture = fileURLToPath(new URL('./fixtures/style-hmr/StyleProbe.vue', import.meta.url))
  const original = await readFile(fixture, 'utf8')
  const external = original.replace(/<style scoped>[\s\S]*?<\/style>/, '<style scoped src="../../../src/styles/evidence-workbench.css"></style>')
  const updates = []
  page.on('console', message => {
    if (/\[vite\].*(hot updated|page reload)/.test(message.text())) updates.push(message.text())
  })
  page.on('load', () => updates.push('page load'))
  try {
    await page.goto('/e2e/fixtures/style-hmr/index.html')
    await expect(page.locator('.workspace')).toHaveCSS('display', 'grid')
    await expect(page.locator('.requirement-card')).toHaveCSS('padding-top', '20px')
    await page.evaluate(() => { window.__styleHmrProbe = true })
    await writeFile(fixture, original.replace('padding: 20px', 'padding: 21px'))
    await expect(page.locator('.requirement-card')).toHaveCSS('padding-top', '21px')
    expect(await page.evaluate(() => window.__styleHmrProbe)).toBe(true)
    // Separate file saves so Windows' watcher does not coalesce the next change.
    await new Promise(resolve => setTimeout(resolve, 250))
    const beforeMove = updates.length
    await writeFile(fixture, external)
    await expect.poll(() => updates.length, { timeout: 10000 }).toBeGreaterThan(beforeMove)
    await expect(page.locator('.requirement-card')).toHaveCSS('display', 'grid')
    await expect(page.locator('.requirement-card')).toHaveCSS('padding-top', '12px')
    await expect(page.locator('.workspace')).toHaveCSS('display', 'grid')
    expect(await page.locator('.workspace').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBe(3)
    await page.reload()
    await expect(page.locator('.requirement-card')).toHaveCSS('display', 'grid')
    const updateCount = updates.length
    await new Promise(resolve => setTimeout(resolve, 250))
    await writeFile(fixture, original)
    await expect.poll(() => updates.length).toBeGreaterThan(updateCount)
    await expect(page.locator('.requirement-card')).toHaveCSS('padding-top', '20px')
    await expect(page.locator('.workspace')).toHaveCSS('display', 'grid')
  } finally {
    await writeFile(fixture, original)
  }
})
