import { expect, test } from '@playwright/test'

test.skip(({ baseURL }) => !baseURL.includes(':4317'), 'Run with playwright.workbench.config.js and the isolated integration harness')
const jd = ['开展用户研究', '运用数据分析', '组织需求评审', '完成容量规划', '管理供应链采购'].join('\n')
const bullets = ['访谈同学并整理预约失败反馈', '在课程项目中整理数据分析表格', '跟进评审工作并记录会议安排',
  '整理页面交互说明', '维护项目文档', '绘制预约流程', '整理测试反馈', '记录界面问题', '评估机器负载并安排扩容窗口', '编写功能说明', '整理操作手册', '记录发布流程']
const resume = `项目经历\n校园预约系统\n${bullets.map(t => `- ${t}`).join('\n')}`
let userId
test.beforeEach(async ({ page }) => {
  userId = `workbench-${Date.now()}-${Math.random().toString(36).slice(2)}`
  await page.addInitScript(({ userId }) => {
    localStorage.setItem('jingzhu_device_id', userId)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.__workbenchCopied = text } } })
  }, { userId })
})
async function api(request, method, url, data) {
  const response = await request[method](`/api${url}`, { headers: { 'X-User-Id': userId }, data })
  expect(response.ok(), `${method} ${url}: ${await response.text()}`).toBeTruthy()
  return response.json()
}
async function ready(request, id) {
  let session
  await expect.poll(async () => { session = await api(request, 'get', `/agent-sessions/${id}`); return session.state }, { timeout: 20000 }).toBe('evidence_ready')
  return session
}
async function create(request, text = jd, resumeText = resume) {
  const j = await api(request, 'post', '/jd', { rawText: text })
  const r = await api(request, 'post', '/resume', { rawText: resumeText })
  const s = await api(request, 'post', '/agent-sessions', { jdId: j.id, resumeId: r.id })
  await api(request, 'post', `/agent-sessions/${s.id}/start`)
  return { id: s.id, session: await ready(request, s.id), resumeId: r.id }
}
async function taskSettled(request, id, taskId = 'task-1') {
  let task
  await expect.poll(async () => { task = await api(request, 'get', `/agent-sessions/${id}/tasks/${taskId}`); return task.operation?.status }).toBe('completed')
  expect(task.operation?.status, JSON.stringify(task.operation)).toBe('completed')
  return task
}
async function press(page, name) {
  await Promise.all([
    page.waitForResponse(r => r.request().method() === 'POST' && /\/api\/agent-sessions\/[^/]+\/tasks\//.test(r.url())),
    page.getByRole('button', { name, exact: true }).click(),
  ])
}

test('input → evidence → local supplement → generation → edited audit → adoption and summary', async ({ page, request }, testInfo) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message))
  await page.goto('/#/jd-input')
  await page.getByPlaceholder('请粘贴岗位JD内容（Ctrl+V）').fill(jd)
  await page.getByRole('button', { name: '解析JD', exact: true }).click()
  await page.getByRole('button', { name: '确认，填写简历' }).click()
  await page.locator('textarea').first().fill(resume)
  await page.getByRole('button', { name: 'AI识别简历', exact: true }).click()
  await page.getByRole('button', { name: '跳过补充，直接分析' }).click()
  await expect(page).toHaveURL(/#\/agent\/[^/]+$/)
  const id = page.url().split('/agent/')[1]
  let session = await ready(request, id)
  await expect(page.locator('.requirement-card')).toHaveCount(5)
  expect(session.tasks.slice(0, 3).map(t => t.relation)).toEqual(['partial', 'transferable', 'pending'])
  expect(session.tasks.slice(0, 3).every(t => t.retrieval.round2.reason === 'related_evidence_found')).toBeTruthy()
  expect(session.tasks[3].retrieval.round2.status).toBe('completed')
  expect(session.tasks[3].relation).toBe('direct')
  expect(session.tasks[4].relation).toBe('none_or_conflict')
  await expect(page.getByRole('button', { name: '确认无误', exact: true })).toHaveCount(0)
  const retrieval = JSON.stringify(session.tasks[0].retrieval)
  await Promise.all([page.waitForResponse(r => r.url().endsWith('/select') && r.request().method() === 'POST'), page.locator('#target-unit').selectOption('unit-1')])
  await expect(page.getByRole('button', { name: '生成候选表达', exact: true })).toBeEnabled()
  await page.getByLabel('补充经历', { exact: true }).fill('我访谈同学并按预约问题归类记录')
  await press(page, '提交补充')
  let task = await taskSettled(request, id)
  expect(task.localFacts).toHaveLength(1)
  expect(JSON.stringify(task.retrieval)).toBe(retrieval)
  session = await api(request, 'get', `/agent-sessions/${id}`)
  expect(session.tasks[1].localFacts).toHaveLength(0)
  await expect(page.getByRole('button', { name: '生成候选表达', exact: true })).toBeEnabled()
  await press(page, '生成候选表达')
  task = await taskSettled(request, id)
  expect(task.candidate.verification.status).toBe('passed')
  await expect(page.getByRole('button', { name: '采用这条表达', exact: true })).toBeEnabled()
  const localFactId = task.localFacts[0].id
  await api(request, 'patch', `/agent-sessions/${id}/tasks/task-1/local-facts/${localFactId}`, { text: '我访谈同学并按预约问题归类记录', correction: true, manual: true })
  task = await taskSettled(request, id)
  expect(task.candidate.verification.status).toBe('unavailable')
  // The correction above bypasses the UI; reload to read the persisted server state.
  await page.reload()
  await expect(page.getByRole('button', { name: '采用这条表达', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: '编辑后检查', exact: true }).click()
  await page.locator('#expression-edit').fill('访谈同学并整理预约失败反馈，归类记录')
  await expect(page.getByRole('button', { name: '采用这条表达', exact: true })).toBeDisabled()
  await press(page, '检查编辑文本')
  task = await taskSettled(request, id)
  expect(task.candidate.contentSource).toBe('user_edited')
  expect(task.candidate.verification.status).toBe('passed')
  await expect(page.getByRole('button', { name: '采用这条表达', exact: true })).toBeEnabled()
  await press(page, '采用这条表达')
  await taskSettled(request, id)
  await expect(page.getByRole('button', { name: '复制当前表达', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '复制当前表达', exact: true }).click()
  expect(await page.evaluate(() => window.__workbenchCopied)).toContain('访谈同学')
  await page.reload()
  await expect(page.locator('.selected-expression')).toContainText('已采用表达')
  const original = await api(request, 'get', `/resume/${session.resumeId}`)
  expect(original.rawText).toContain(bullets[0]); expect(original.rawText).not.toContain('归类记录')
  await page.screenshot({ path: testInfo.outputPath('workbench.png'), fullPage: true })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await page.getByRole('link', { name: '查看结果汇总' }).click()
  await expect(page.locator('.summary')).toContainText('归类记录')
  expect(errors).toEqual([])
})

test('manual evidence and explicit denial never start a third search; keep/skip are task-local', async ({ page, request }) => {
  const { id, session } = await create(request, jd, `${resume}\n外部实习项目\n- 整理实习功能文档`)
  const retrieval = JSON.stringify(session.tasks.map(t => t.retrieval))
  await page.goto(`/#/agent/${id}`)
  await Promise.all([page.waitForResponse(r => r.url().endsWith('/select') && r.request().method() === 'POST'), page.locator('#target-unit').selectOption('unit-1')])
  await taskSettled(request, id)
  await expect(page.getByRole('button', { name: '没有做过', exact: true })).toBeEnabled()
  await press(page, '没有做过')
  const task = await taskSettled(request, id)
  expect(task.supplementationPaused).toBeTruthy()
  expect(task.localFacts[0].quality).toBe('not_done')
  await expect(page.getByText('自动追问已停止。', { exact: false })).toBeVisible()
  await Promise.all([page.waitForResponse(r => r.url().endsWith('/select') && r.request().method() === 'POST'), page.locator('#target-unit').selectOption('unit-13')])
  await taskSettled(request, id)
  await api(request, 'patch', `/agent-sessions/${id}/tasks/task-1/local-facts/${task.localFacts[0].id}`, { text: '我访谈同学并整理记录', correction: true, manual: true })
  const corrected = await taskSettled(request, id)
  const activeFact = corrected.localFacts.find(f => !f.replaced)
  expect(activeFact.unitId).toBe('unit-1'); expect(activeFact.projectId).toBe('projects-1')
  await expect(page.locator('#target-unit')).toHaveValue('unit-13')
  await Promise.all([page.waitForResponse(r => r.url().endsWith('/select') && r.request().method() === 'POST'), page.locator('#target-unit').selectOption('unit-1')])
  await taskSettled(request, id)
  await page.getByText('手动选择已有经历进行评估', { exact: true }).click()
  await page.locator('.check-row input').nth(8).check()
  await press(page, '评估选定经历')
  await taskSettled(request, id)
  const after = await api(request, 'get', `/agent-sessions/${id}`)
  expect(JSON.stringify(after.tasks.map(t => t.retrieval))).toBe(retrieval)
  await expect(page.getByRole('button', { name: '保持原文', exact: true })).toBeEnabled()
  await press(page, '保持原文')
  await taskSettled(request, id)
  await expect(page.locator('.selected-expression')).toContainText('已保持原文')
  await page.locator('.requirement-card').nth(1).click()
  await press(page, '跳过此要求')
  await taskSettled(request, id, 'task-2')
  const final = await api(request, 'get', `/agent-sessions/${id}`)
  expect(final.tasks[0].selectedExpression.text).toContain(bullets[0])
  expect(final.tasks[1].state).toBe('skipped')
})

test('degraded judgment still completes; expired lease reuses completed batches', async ({ page, request }) => {
  await request.post('/api/e2e/fail-next-judge')
  const j = await api(request, 'post', '/jd', { rawText: '开展用户研究' })
  const r = await api(request, 'post', '/resume', { rawText: resume })
  const created = await api(request, 'post', '/agent-sessions', { jdId: j.id, resumeId: r.id })
  await page.goto(`/#/agent/${created.id}`)
  let session = await ready(request, created.id)
  expect(session.tasks[0].relation).toBe('pending')
  expect(session.tasks[0].retrieval.round1.status).toBe('completed')
  expect(session.tasks[0].retrieval.round1.batches).toHaveLength(1)
  expect(session.tasks[0].retrieval.round1.batches[0].runtime.degraded).toBe(true)
  await expect(page.getByRole('button', { name: '重试分析', exact: true })).toHaveCount(0)
  const operationId = session.tasks[0].retrieval.round1.operationId
  const before = (await (await request.get('/api/e2e/metrics')).json()).calls.filter(c => c.stage === 'judge').length
  await request.post(`/api/e2e/expire-analysis/${created.id}`)
  await page.reload()
  session = await ready(request, created.id)
  const after = (await (await request.get('/api/e2e/metrics')).json()).calls.filter(c => c.stage === 'judge').length
  expect(after).toBe(before)
  expect(session.tasks[0].retrieval.round1.operationId).toBe(operationId)
})

test('three-column layout: long requirement, seven evidence, sticky actions; open → evidence → optimize → back', async ({ page, request }, testInfo) => {
  const longRequirement = '开展用户研究，深入客户业务场域挖掘真实痛点，独立完成需求拆解、优先级排序与产品方案设计，输出高质量的PRD及原型，并持续跟进版本交付与跨团队协同，确保需求链路闭环。'
  const jd = [longRequirement, '运用数据分析', '组织需求评审', '完成容量规划', '管理供应链采购'].join('\n')
  const bullets = ['访谈同学并整理预约失败反馈', '访谈食堂商户记录排队痛点', '访谈图书馆管理员整理借阅诉求', '访谈社团负责人收集活动报名问题', '访谈校医院护士整理挂号反馈', '访谈宿舍管理员记录报修流程', '访谈体育部整理场地预约诉求', '维护项目文档', '绘制预约流程']
  const resumeText = `项目经历\n校园预约系统\n${bullets.map(t => `- ${t}`).join('\n')}`
  const { id, session } = await create(request, jd, resumeText)
  expect(session.tasks[0].relation).toBe('partial')
  expect(session.tasks[0].judgments.filter(j => j.relation === 'partial')).toHaveLength(7)

  await page.goto('/#/history')
  await page.goto(`/#/agent/${id}`)
  await expect(page.locator('.requirement-card')).toHaveCount(5)
  await expect(page.locator('.conclusion-strip')).toContainText('当前选中：要求 1')
  await expect(page.locator('.conclusion-strip')).toContainText('部分支持')
  await expect(page.locator('.evidence')).toHaveCount(3)
  await expect(page.getByRole('button', { name: '查看其他相关经历（4）', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '生成候选表达', exact: true })).toBeDisabled()
  await expect(page.locator('.detail-actions')).toContainText('先选择一条需要修改的原文。')

  const columns = () => page.locator('.workspace').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length)
  if (testInfo.project.name === 'desktop') {
    expect(await columns()).toBe(3)
    await expect(page.locator('.toolbar')).toContainText('共 5 条岗位要求 · 0 条已处理')
    const fits = await page.locator('.basis-card h2').evaluate(el => {
      const owner = el.closest('.detail-middle').getBoundingClientRect()
      const box = el.getBoundingClientRect()
      return box.left >= owner.left - 1 && box.right <= owner.right + 1 && el.scrollWidth <= el.clientWidth + 1
    })
    expect(fits).toBeTruthy()
    const listLayout = await page.locator('.requirements').evaluate(el => {
      const list = el.querySelector('.requirement-list')
      const title = el.querySelector('.req-title')
      const hint = el.querySelector('.scroll-hint')
      return {
        listBottom: list.getBoundingClientRect().bottom,
        hintTop: hint.getBoundingClientRect().top,
        columnBottom: el.getBoundingClientRect().bottom,
        lineClamp: getComputedStyle(title).webkitLineClamp,
        titleFits: title.scrollHeight <= title.clientHeight + 1,
        contentInsideCard: title.getBoundingClientRect().bottom <= title.closest('.requirement-card').getBoundingClientRect().bottom,
      }
    })
    expect(listLayout.titleFits).toBeTruthy()
    expect(listLayout.contentInsideCard).toBeTruthy()
    expect(listLayout.lineClamp).toBe('none')
    expect(listLayout.hintTop - listLayout.listBottom).toBeLessThan(20)
    expect(listLayout.columnBottom - listLayout.listBottom).toBeLessThan(70)
    await page.getByRole('button', { name: '生成候选表达', exact: true }).scrollIntoViewIfNeeded()
    const generateBox = await page.getByRole('button', { name: '生成候选表达', exact: true }).boundingBox()
    expect(generateBox.y + generateBox.height).toBeLessThanOrEqual(1000)
    await page.locator('.detail-actions').evaluate(el => { el.scrollTop = 0 })
    await page.screenshot({ path: 'e2e/screenshots/workbench-layout-desktop-1440.png', fullPage: true })
    await page.setViewportSize({ width: 1024, height: 900 })
    expect(await columns()).toBe(2)
    await page.screenshot({ path: 'e2e/screenshots/workbench-layout-tablet-1024.png', fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await columns()).toBe(1)
    await page.screenshot({ path: 'e2e/screenshots/workbench-layout-phone-390.png', fullPage: true })
    await page.setViewportSize({ width: 1440, height: 1000 })
  } else {
    expect(await columns()).toBe(1)
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()

  await expect(page.locator('.evidence').first().locator('blockquote')).toBeVisible()
  await page.locator('.evidence-toggle').nth(1).click()
  await expect(page.locator('.evidence').nth(1).locator('blockquote')).toBeVisible()
  await page.locator('.evidence').first().getByText('查看原文位置', { exact: true }).click()
  await expect(page.locator('.evidence').first().getByText('字符', { exact: false }).first()).toBeVisible()
  await page.getByRole('button', { name: '查看其他相关经历（4）', exact: true }).click()
  await expect(page.locator('.evidence')).toHaveCount(7)

  await Promise.all([page.waitForResponse(r => r.url().endsWith('/select') && r.request().method() === 'POST'), page.locator('#target-unit').selectOption('unit-1')])
  await taskSettled(request, id)
  await expect(page.getByRole('button', { name: '生成候选表达', exact: true })).toBeEnabled()
  await press(page, '生成候选表达')
  await taskSettled(request, id)
  await expect(page.locator('.candidate-card')).toBeVisible()

  await page.getByRole('button', { name: '返回上一页' }).click()
  await expect(page).toHaveURL(/#\/history/)
})
