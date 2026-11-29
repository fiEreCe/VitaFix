import { expect, test } from '@playwright/test'
import { installApiMocks } from './fixtures.js'

test.beforeEach(async ({ page }) => { await installApiMocks(page) })

for (const [name, path, ready] of [
  ['supplement', '/supplement?jdId=jd-1&resumeId=resume-1', '.add-form'],
  ['history', '/history', '.history-card'],
  ['demo', '/demo', '.demo-detail'],
]) {
  test(`${name} theme and responsive controls`, async ({ page }, testInfo) => {
    await page.goto('/#' + path)
    await expect(page.locator(ready).first()).toBeVisible()
    await expect(page.locator('.app-page')).toHaveCSS('background-color', 'rgb(245, 241, 231)')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    const buttons = page.getByRole('button')
    for (const button of await buttons.all()) {
      if (await button.isVisible()) {
        const box = await button.boundingBox()
        expect(box.width).toBeGreaterThanOrEqual(44)
        expect(box.height).toBeGreaterThanOrEqual(44)
      }
    }
    await page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true, animations: 'disabled' })
  })
}

test('supplement preserves add, checkbox, remove and save before creating session', async ({ page }) => {
  const writes = []
  await page.route('**/api/supplement', async route => {
    writes.push({ path: 'supplement', body: route.request().postDataJSON() })
    await route.fulfill({ json: {} })
  })
  await page.route('**/api/agent-sessions', async route => {
    if (route.request().method() !== 'POST') return route.fallback()
    writes.push({ path: 'session', body: route.request().postDataJSON() })
    await route.fulfill({ json: { id: 'session-1' } })
  })
  await page.goto('/#/supplement?jdId=jd-1&resumeId=resume-1')
  await page.getByLabel('标题', { exact: true }).fill('用户研究项目')
  await page.getByLabel('描述', { exact: true }).fill('整理访谈反馈并记录个人行动。')
  await page.getByRole('button', { name: '添加这条经历' }).click()
  await expect(page.locator('.item-card')).toHaveCount(1)
  await page.getByLabel('已在简历中包含').check()
  await expect(page.getByRole('button', { name: '保存并开始分析' })).toBeEnabled()
  await page.getByRole('button', { name: '删除经历：用户研究项目' }).click()
  await expect(page.locator('.item-card')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '跳过，直接分析' })).toBeEnabled()
  await page.getByLabel('标题', { exact: true }).fill('产品实习')
  await page.getByRole('button', { name: '添加这条经历' }).click()
  await page.getByRole('button', { name: '保存并开始分析' }).click()
  await expect(page).toHaveURL(/#\/agent\/session-1$/)
  expect(writes.map(w => w.path)).toEqual(['supplement', 'session'])
  expect(writes[0].body.items[0].title).toBe('产品实习')
})

test('history exposes visible actions and themes teleported rename and delete dialogs', async ({ page }) => {
  const writes = []
  await page.route(/\/api\/analysis\/analysis-1(?:\/name)?$/, async route => {
    writes.push(route.request().method())
    await route.fulfill({ json: {} })
  })
  await page.goto('/#/history')
  await page.getByRole('button', { name: '重命名分析：合成岗位匹配分析', exact: true }).click()
  await expect(page.locator('.van-dialog')).toBeVisible()
  await expect(page.locator('.van-dialog__confirm')).toHaveCSS('color', 'rgb(44, 91, 72)')
  await page.locator('.van-dialog input').fill('新的分析名称')
  await page.locator('.van-dialog__confirm').click()
  await expect(page.getByRole('button', { name: '打开分析：新的分析名称', exact: true })).toBeVisible()
  await expect(page.locator('.van-dialog')).toBeHidden()
  await page.getByRole('button', { name: '删除分析：新的分析名称', exact: true }).click()
  const deletion = page.locator('.van-dialog').filter({ hasText: '确认删除' })
  await expect(deletion).toContainText('共享材料')
  await expect(deletion.locator('.van-dialog__confirm')).toHaveCSS('color', 'rgb(166, 61, 50)')
  await deletion.locator('.van-dialog__cancel').click()
  await expect(deletion).toBeHidden()
  expect(writes).toEqual(['PUT'])
  await page.getByRole('button', { name: '删除分析：新的分析名称', exact: true }).click()
  await deletion.locator('.van-dialog__confirm').click()
  await expect(page.locator('.history-card')).toHaveCount(1)
  expect(writes).toEqual(['PUT', 'DELETE'])
  await expect(page.getByRole('button', { name: '删除优化会话：示例组织 · 产品岗位', exact: true })).toBeVisible()
})

test('history retains loading, failure retry and empty states in the page theme', async ({ page }) => {
  let fail = true
  let release
  const loading = new Promise(resolve => { release = resolve })
  await page.route('**/api/agent-sessions?*', async route => {
    await loading
    await route.fulfill(fail ? { status: 503, json: { error: '暂时无法读取记录' } } : { json: { list: [] } })
  })
  await page.route('**/api/analysis?*', route => route.fulfill({ json: { list: [] } }))
  await page.goto('/#/history')
  await expect(page.getByRole('heading', { name: '正在加载历史记录' })).toBeVisible()
  release()
  await expect(page.getByRole('heading', { name: '历史记录加载失败' })).toBeVisible()
  await expect(page.locator('.status-panel__retry')).toHaveCSS('background-color', 'rgb(44, 91, 72)')
  fail = false
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByRole('heading', { name: '还没有分析或优化记录' })).toBeVisible()
  await expect(page.locator('.history-card')).toHaveCount(0)
})

test('demo completes all six steps, restarts and opens real input without API writes', async ({ page }) => {
  const writes = []
  page.on('request', req => { if (req.method() !== 'GET' && !req.url().endsWith('/api/track')) writes.push(req.url()) })
  await page.goto('/#/demo')
  for (let i = 0; i < 5; i++) await page.getByTestId('demo-next').click()
  await expect(page.locator('[aria-current="step"]')).toContainText('修改效果验证')
  await page.getByTestId('demo-restart').click()
  await expect(page.locator('[aria-current="step"]')).toContainText('岗位要求')
  expect(writes).toEqual([])
  await page.getByRole('button', { name: '使用自己的材料' }).click()
  await expect(page).toHaveURL(/#\/jd-input$/)
})
