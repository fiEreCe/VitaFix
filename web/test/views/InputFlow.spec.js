import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import JdInput from '../../src/views/JdInput.vue'
import { jdApi } from '../../src/api'
import ResumeInput from '../../src/views/ResumeInput.vue'
import { saveAgentRecovery } from '../../src/utils/agentRecovery.js'

const {
  push,
  replace,
  back,
  resumeCreate,
  resumeUpload,
  supplementUpsert,
  agentCreate,
  agentStart,
  routeQuery,
} = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
  resumeCreate: vi.fn(),
  resumeUpload: vi.fn(),
  supplementUpsert: vi.fn(),
  agentCreate: vi.fn(),
  agentStart: vi.fn(),
  routeQuery: { jdId: 'jd-1' },
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: routeQuery }),
  useRouter: () => ({ push, replace, back }),
}))

vi.mock('../../src/api', () => ({
  jdApi: {
    create: vi.fn(),
    ocr: vi.fn(),
  },
  resumeApi: {
    create: resumeCreate,
    upload: resumeUpload,
  },
  supplementApi: {
    upsert: supplementUpsert,
  },
  agentSessionApi: {
    create: agentCreate,
    start: agentStart,
  },
}))

describe('input flow semantics', () => {
  beforeEach(() => {
    push.mockReset()
    replace.mockReset()
    back.mockReset()
    resumeCreate.mockReset()
    resumeUpload.mockReset()
    supplementUpsert.mockReset()
    agentCreate.mockReset()
    agentStart.mockReset()
    jdApi.create.mockReset()
    localStorage.clear()
    Object.keys(routeQuery).forEach((key) => delete routeQuery[key])
    routeQuery.jdId = 'jd-1'
  })

  async function expectRovingTabs(Component, prefix) {
    const wrapper = mount(Component, { attachTo: document.body })
    const tabs = wrapper.findAll('[role="tab"]')

    expect(wrapper.get('[role="tablist"]').attributes('aria-label')).toBe('输入方式')
    expect(tabs).toHaveLength(2)
    expect(tabs[0].element.tagName).toBe('BUTTON')
    expect(tabs[0].attributes('id')).toBe(`${prefix}-tab-0`)
    expect(tabs[0].attributes('aria-controls')).toBe(`${prefix}-panel-0`)
    expect(tabs[0].attributes('aria-selected')).toBe('true')
    expect(tabs[0].attributes('tabindex')).toBe('0')
    expect(tabs[1].attributes('aria-selected')).toBe('false')
    expect(tabs[1].attributes('tabindex')).toBe('-1')

    const firstPanel = wrapper.get('[role="tabpanel"]')
    expect(firstPanel.attributes('id')).toBe(`${prefix}-panel-0`)
    expect(firstPanel.attributes('aria-labelledby')).toBe(`${prefix}-tab-0`)

    tabs[0].element.focus()
    await tabs[0].trigger('keydown', { key: 'ArrowRight' })
    await nextTick()
    expect(tabs[1].attributes('aria-selected')).toBe('true')
    expect(tabs[1].attributes('tabindex')).toBe('0')
    expect(document.activeElement).toBe(tabs[1].element)
    expect(wrapper.get('[role="tabpanel"]').attributes('aria-labelledby')).toBe(`${prefix}-tab-1`)

    await tabs[1].trigger('keydown', { key: 'ArrowRight' })
    expect(document.activeElement).toBe(tabs[0].element)
    await tabs[0].trigger('keydown', { key: 'End' })
    expect(document.activeElement).toBe(tabs[1].element)
    await tabs[1].trigger('keydown', { key: 'Home' })
    expect(document.activeElement).toBe(tabs[0].element)
    await tabs[0].trigger('keydown', { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(tabs[1].element)

    wrapper.unmount()
  }

  it('implements roving keyboard focus for JD input methods', async () => {
    await expectRovingTabs(JdInput, 'jd-method')
  })

  it('explains the JD input and parsing states without losing text when parsing fails', async () => {
    const wrapper = mount(JdInput)
    expect(wrapper.get('#jd-input-hint').text()).toBe('填写岗位描述后即可解析')

    await wrapper.findAll('[role="tab"]')[1].trigger('click')
    expect(wrapper.get('#jd-input-hint').text()).toBe('上传截图并确认识别文字后即可解析')

    await wrapper.findAll('[role="tab"]')[0].trigger('click')
    wrapper.vm.jdText = '负责用户研究、需求分析和原型设计。'
    await nextTick()
    expect(wrapper.get('#jd-input-hint').text()).toBe('请确认岗位原文完整后再解析')

    let rejectParse
    jdApi.create.mockReturnValueOnce(new Promise((resolve, reject) => { rejectParse = reject }))
    const pending = wrapper.vm.submitJD()
    await nextTick()
    expect(wrapper.get('#jd-input-hint').text()).toBe('正在解析岗位描述，请稍候')
    rejectParse(new Error('服务暂时不可用'))
    await pending
    await flushPromises()
    expect(wrapper.vm.jdText).toBe('负责用户研究、需求分析和原型设计。')
    expect(wrapper.get('#jd-input-hint').text()).toBe('请确认岗位原文完整后再解析')
    wrapper.unmount()
  })

  it('implements roving keyboard focus for resume input methods', async () => {
    await expectRovingTabs(ResumeInput, 'resume-method')
  })

  it('keeps the native resume file input as the only focusable upload control', async () => {
    const wrapper = mount(ResumeInput)
    const tabs = wrapper.findAll('[role="tab"]')

    await tabs[1].trigger('click')
    const dropZone = wrapper.get('label[for="resume-file"]')
    const input = wrapper.get('#resume-file')

    expect(dropZone.attributes('role')).toBeUndefined()
    expect(dropZone.attributes('tabindex')).toBeUndefined()
    expect(input.attributes('accept')).toBe('.pdf,.docx,.txt')
    expect(input.attributes('disabled')).toBeUndefined()

    wrapper.vm.uploading = true
    await nextTick()
    expect(input.attributes('disabled')).toBeDefined()

    const source = readFileSync(resolve('src/views/ResumeInput.vue'), 'utf8')
    expect(source).not.toMatch(/<label[\s\S]*?@keydown/)
    expect(source).toMatch(/<input[\s\S]*?:disabled="processing"/)
    expect(readFileSync(resolve('src/styles/resume-input.css'), 'utf8')).toMatch(/\.drop-zone:focus-within/)
  })

  it('ignores a dropped file while a resume upload is already pending', async () => {
    let resolveUpload
    resumeUpload.mockReturnValue(new Promise((resolve) => {
      resolveUpload = resolve
    }))

    const wrapper = mount(ResumeInput)
    await wrapper.findAll('[role="tab"]')[1].trigger('click')

    const firstFile = new File(['first'], 'first.pdf', { type: 'application/pdf' })
    const secondFile = new File(['second'], 'second.pdf', { type: 'application/pdf' })
    const input = wrapper.get('#resume-file')
    Object.defineProperty(input.element, 'files', { configurable: true, value: [firstFile] })

    await input.trigger('change')
    expect(resumeUpload).toHaveBeenCalledTimes(1)

    await wrapper.get('label.drop-zone').trigger('drop', {
      dataTransfer: { files: [secondFile] },
    })
    expect(resumeUpload).toHaveBeenCalledTimes(1)

    resolveUpload({ id: 'resume-1', rawText: 'resume', parsed: {} })
    await flushPromises()
  })

  async function mountUploadedResume(result) {
    resumeUpload.mockResolvedValueOnce(result)
    const wrapper = mount(ResumeInput)
    await wrapper.findAll('[role="tab"]')[1].trigger('click')
    const file = new File(['resume'], 'resume.pdf', { type: 'application/pdf' })
    const input = wrapper.get('#resume-file')
    Object.defineProperty(input.element, 'files', { configurable: true, value: [file] })
    await input.trigger('change')
    await flushPromises()
    return wrapper
  }

  it('renders summary, bullets, certifications and other sections without duplicating description', async () => {
    const wrapper = await mountUploadedResume({
      id: 'resume-1',
      rawText: '简历',
      parsed: {
        summary: '认真负责，善于沟通。',
        education: [],
        experience: [{
          company: '示例公司',
          position: '实习生',
          period: '2025.06-2025.09',
          description: '不应重复展示的整段描述',
          bullets: [
            { id: 'exp-1-b1', text: '参与用户访谈' },
            { id: 'exp-1-b2', text: '整理需求清单' },
          ],
        }],
        projects: [{
          name: '项目A',
          role: '成员',
          period: '2024',
          description: '',
          bullets: [{ id: 'proj-1-b1', text: '设计问卷' }],
        }],
        skills: ['SQL'],
        certifications: ['英语六级'],
        otherSections: [{ title: '校园经历', content: '组织校园活动' }],
      },
    })

    const text = wrapper.text()
    expect(text).toContain('个人评价')
    expect(text).toContain('认真负责，善于沟通。')
    expect(text).toContain('工作与实习经历')
    expect(text).toContain('参与用户访谈')
    expect(text).toContain('整理需求清单')
    expect(text).toContain('设计问卷')
    expect(text).not.toContain('不应重复展示的整段描述')
    expect(text).toContain('证书与语言')
    expect(text).toContain('英语六级')
    expect(text).toContain('其他内容')
    expect(text).toContain('校园经历')
    expect(text).toContain('组织校园活动')
    expect(wrapper.findAll('.bullet-list li')).toHaveLength(3)

    wrapper.unmount()
  })

  it('falls back to the full description for legacy resumes without bullets', async () => {
    const wrapper = await mountUploadedResume({
      id: 'legacy-resume',
      rawText: '旧公司 实习生\n旧版整段经历',
      parsed: {
        education: [],
        experience: [{
          company: '旧公司',
          position: '实习生',
          period: '2023',
          description: '旧版整段经历，按原样展示。',
        }],
        projects: [],
        skills: [],
        certifications: [],
      },
    })

    expect(wrapper.text()).toContain('旧版整段经历，按原样展示。')
    expect(wrapper.findAll('.bullet-list')).toHaveLength(0)
    expect(wrapper.text()).toContain('跳过补充，直接分析')

    wrapper.unmount()
  })

  it('warns and hides direct skip when no work or project experience is recognized', async () => {
    const wrapper = await mountUploadedResume({
      id: 'resume-only-summary',
      rawText: '张三\n个人评价\n认真负责',
      parsed: {
        summary: '认真负责',
        education: [],
        experience: [],
        projects: [],
        skills: [],
        certifications: [],
        otherSections: [],
      },
    })

    expect(wrapper.text()).toContain('未识别到可分析的工作或项目经历')
    expect(wrapper.text()).toContain('确认，补充额外经历')
    expect(wrapper.text()).not.toContain('跳过补充，直接分析')

    wrapper.unmount()
  })

  it('drops the previous result as soon as a new file upload starts', async () => {
    const wrapper = await mountUploadedResume({
      id: 'resume-1',
      rawText: '简历',
      parsed: {
        summary: '',
        education: [],
        experience: [{
          company: '旧公司',
          position: '实习生',
          description: '',
          bullets: [{ id: 'exp-1-b1', text: '旧结果内容' }],
        }],
        projects: [],
        skills: [],
        certifications: [],
        otherSections: [],
      },
    })
    expect(wrapper.text()).toContain('旧结果内容')

    resumeUpload.mockReturnValueOnce(new Promise(() => {}))
    const nextFile = new File(['next'], 'next.pdf', { type: 'application/pdf' })
    const input = wrapper.get('#resume-file')
    Object.defineProperty(input.element, 'files', { configurable: true, value: [nextFile] })
    await input.trigger('change')
    await nextTick()

    expect(wrapper.text()).not.toContain('旧结果内容')
    expect(wrapper.findAll('.action-row')).toHaveLength(0)

    wrapper.unmount()
  })

  it('clears the stale resume id after a failed upload so next-step actions cannot appear', async () => {
    resumeUpload.mockRejectedValueOnce(Object.assign(new Error('解析失败'), { requestId: 'req-1' }))
    const wrapper = mount(ResumeInput)
    await wrapper.findAll('[role="tab"]')[1].trigger('click')
    const input = wrapper.get('#resume-file')
    Object.defineProperty(input.element, 'files', {
      configurable: true,
      value: [new File(['bad'], 'bad.pdf', { type: 'application/pdf' })],
    })
    await input.trigger('change')
    await flushPromises()

    expect(wrapper.findAll('.action-row')).toHaveLength(0)
    expect(input.attributes('disabled')).toBeUndefined()
    expect(resumeUpload).toHaveBeenCalledTimes(1)

    wrapper.unmount()
  })

  function layoutBlockedError() {
    return Object.assign(
      new Error('检测到 PDF 文字顺序可能错乱，建议上传 DOCX 或按阅读顺序粘贴文本'),
      {
        code: 'RESUME_LAYOUT_DISORDERED',
        canForce: true,
        signals: [
          'content_before_first_heading',
          'adjacent_headings',
          'personal_info_after_first_heading',
        ],
      },
    )
  }

  it('shows guidance instead of next steps when a PDF layout is blocked', async () => {
    resumeUpload.mockRejectedValueOnce(layoutBlockedError())
    const wrapper = mount(ResumeInput)
    await wrapper.findAll('[role="tab"]')[1].trigger('click')
    const input = wrapper.get('#resume-file')
    Object.defineProperty(input.element, 'files', {
      configurable: true,
      value: [new File(['pdf'], 'resume.pdf', { type: 'application/pdf' })],
    })
    await input.trigger('change')
    await flushPromises()

    expect(wrapper.text()).toContain('PDF 排版顺序可能错乱')
    expect(wrapper.text()).toContain('粘贴文本')
    expect(wrapper.text()).toContain('重新选择文件（推荐 DOCX）')
    expect(wrapper.text()).toContain('仍然尝试识别')
    expect(wrapper.findAll('.action-row')).toHaveLength(0)
    expect(wrapper.vm.currentResumeId).toBe('')

    wrapper.unmount()
  })

  it('forces a retry and requires confirmation before continuing', async () => {
    resumeUpload.mockRejectedValueOnce(layoutBlockedError())
    const wrapper = mount(ResumeInput)
    await wrapper.findAll('[role="tab"]')[1].trigger('click')
    const input = wrapper.get('#resume-file')
    Object.defineProperty(input.element, 'files', {
      configurable: true,
      value: [new File(['pdf'], 'resume.pdf', { type: 'application/pdf' })],
    })
    await input.trigger('change')
    await flushPromises()

    resumeUpload.mockResolvedValueOnce({
      id: 'resume-forced',
      rawText: '简历',
      parserVersion: 'resume-basic-v1',
      parsed: {
        education: [],
        experience: [{
          company: '示例公司',
          position: '实习生',
          description: '',
          bullets: [{ id: 'exp-1-b1', text: '参与用户访谈' }],
        }],
        projects: [],
        skills: [],
        certifications: [],
        otherSections: [],
      },
      layoutWarning: { signals: ['content_before_first_heading', 'adjacent_headings'] },
    })

    await wrapper.get('[data-test="force-upload"]').trigger('click')
    await flushPromises()

    expect(resumeUpload).toHaveBeenLastCalledWith(expect.any(File), { force: true })
    expect(wrapper.text()).toContain('识别结果可能不准确')
    expect(wrapper.text()).toContain('我已核对识别结果，仍要继续')

    await wrapper.vm.goSupplement()
    expect(push).not.toHaveBeenCalled()

    await wrapper.get('input[type="checkbox"]').setValue(true)
    await flushPromises()
    await wrapper.vm.goSupplement()
    expect(push).toHaveBeenCalledWith(expect.objectContaining({ path: '/supplement' }))

    wrapper.unmount()
  })

  it('clears the layout warning when a new file is selected', async () => {
    resumeUpload.mockRejectedValueOnce(layoutBlockedError())
    const wrapper = mount(ResumeInput)
    await wrapper.findAll('[role="tab"]')[1].trigger('click')
    const input = wrapper.get('#resume-file')
    Object.defineProperty(input.element, 'files', {
      configurable: true,
      value: [new File(['pdf'], 'resume.pdf', { type: 'application/pdf' })],
    })
    await input.trigger('change')
    await flushPromises()
    expect(wrapper.text()).toContain('PDF 排版顺序可能错乱')

    resumeUpload.mockReturnValueOnce(new Promise(() => {}))
    Object.defineProperty(input.element, 'files', {
      configurable: true,
      value: [new File(['next'], 'next.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })],
    })
    await input.trigger('change')
    await nextTick()

    expect(wrapper.text()).not.toContain('PDF 排版顺序可能错乱')
    wrapper.unmount()
  })

  it('lets the user recover from a blocked PDF by pasting text', async () => {
    resumeUpload.mockRejectedValueOnce(layoutBlockedError())
    const wrapper = mount(ResumeInput)
    await wrapper.findAll('[role="tab"]')[1].trigger('click')
    const input = wrapper.get('#resume-file')
    Object.defineProperty(input.element, 'files', {
      configurable: true,
      value: [new File(['pdf'], 'resume.pdf', { type: 'application/pdf' })],
    })
    await input.trigger('change')
    await flushPromises()

    await wrapper.get('[data-test="paste-action"]').trigger('click')
    await flushPromises()

    expect(wrapper.vm.method).toBe('paste')
    expect(wrapper.text()).not.toContain('PDF 排版顺序可能错乱')

    wrapper.vm.resumeText = '张三\n教育背景\n示例大学'
    resumeCreate.mockResolvedValueOnce({
      id: 'resume-text',
      parsed: {
        education: [], experience: [], projects: [], skills: [], certifications: [], otherSections: [],
      },
    })
    await wrapper.vm.handlePrimary()
    await flushPromises()

    expect(resumeCreate).toHaveBeenCalledWith('张三\n教育背景\n示例大学')
    wrapper.unmount()
  })

  it('opens the file picker after switching from paste back to upload', async () => {
    resumeUpload.mockRejectedValueOnce(layoutBlockedError())
    const wrapper = mount(ResumeInput, { attachTo: document.body })
    await wrapper.findAll('[role="tab"]')[1].trigger('click')
    const input = wrapper.get('#resume-file')
    Object.defineProperty(input.element, 'files', {
      configurable: true,
      value: [new File(['pdf'], 'resume.pdf', { type: 'application/pdf' })],
    })
    await input.trigger('change')
    await flushPromises()

    // 使用顶部 tab 切到粘贴（不清理警告），保留警告卡中的“重新选择文件”入口，
    // 以此覆盖 chooseAnotherFile 在输入面板尚未挂载时必须等待 nextTick 的修复。
    await wrapper.findAll('[role="tab"]')[0].trigger('click')
    expect(wrapper.vm.method).toBe('paste')

    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
    await wrapper.get('[data-test="choose-file"]').trigger('click')
    await flushPromises()

    expect(wrapper.vm.method).toBe('upload')
    expect(clickSpy).toHaveBeenCalled()
    clickSpy.mockRestore()
    wrapper.unmount()
  })

  it('does not silently re-upload the retained PDF from the paste tab', async () => {
    resumeUpload.mockRejectedValueOnce(layoutBlockedError())
    const wrapper = mount(ResumeInput)
    await wrapper.findAll('[role="tab"]')[1].trigger('click')
    const input = wrapper.get('#resume-file')
    Object.defineProperty(input.element, 'files', {
      configurable: true,
      value: [new File(['pdf'], 'resume.pdf', { type: 'application/pdf' })],
    })
    await input.trigger('change')
    await flushPromises()

    await wrapper.get('[data-test="paste-action"]').trigger('click')
    await wrapper.vm.handlePrimary()
    await flushPromises()

    expect(resumeUpload).toHaveBeenCalledTimes(1)
    expect(resumeCreate).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('uses a named button contract for deleting a supplemental experience', () => {
    const source = readFileSync(resolve('src/views/Supplement.vue'), 'utf8')

    expect(source).toMatch(/<button[\s\S]*?:aria-label="`删除经历：\$\{item\.title\}`"[\s\S]*?@click="removeItem\(idx\)"/)
    expect(source).toMatch(/<van-icon\s+name="cross"\s+aria-hidden="true"/)
  })

  it('does not create a session when saving supplemental experiences fails', async () => {
    routeQuery.jdId = 'jd-1'
    routeQuery.resumeId = 'resume-1'
    supplementUpsert.mockRejectedValueOnce(new Error('network down'))

    const { default: Supplement } = await import('../../src/views/Supplement.vue')
    const wrapper = mount(Supplement)
    wrapper.vm.items = [{
      type: '实习',
      title: '数据分析实习',
      period: '2024.06-2024.09',
      description: '使用SQL分析用户行为',
    }]

    await wrapper.vm.saveAndAnalyze()
    await flushPromises()

    expect(supplementUpsert).toHaveBeenCalledWith('resume-1', wrapper.vm.items)
    expect(agentCreate).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('saves supplemental experiences first and creates a fresh session even with a recovery record', async () => {
    routeQuery.jdId = 'jd-1'
    routeQuery.resumeId = 'resume-1'
    saveAgentRecovery({ id: 'session-old', jdId: 'jd-1', resumeId: 'resume-1' })
    supplementUpsert.mockResolvedValue({ id: 'supplement-1', items: [] })
    agentCreate.mockResolvedValue({ id: 'session-new' })

    const { default: Supplement } = await import('../../src/views/Supplement.vue')
    const wrapper = mount(Supplement)
    wrapper.vm.items = [{
      type: '项目',
      title: '数据分析项目',
      period: '2024',
      description: '使用SQL分析用户行为',
    }]

    await wrapper.vm.saveAndAnalyze()
    await flushPromises()

    expect(supplementUpsert).toHaveBeenCalledTimes(1)
    expect(supplementUpsert).toHaveBeenCalledWith('resume-1', wrapper.vm.items)
    expect(agentCreate).toHaveBeenCalledWith('jd-1', 'resume-1')
    expect(replace).toHaveBeenCalledWith('/agent/session-new')
    wrapper.unmount()
  })

  it('creates the session once, saves recovery, and enters the workbench immediately', async () => {
    let resolveCreate
    agentCreate.mockReturnValue(new Promise((resolve) => {
      resolveCreate = resolve
    }))
    routeQuery.jdId = 'jd-1'
    routeQuery.resumeId = 'resume-1'
    routeQuery.skip = '1'

    const { default: Supplement } = await import('../../src/views/Supplement.vue')
    const wrapper = mount(Supplement)
    await flushPromises()
    expect(agentCreate).toHaveBeenCalledTimes(1)

    await wrapper.vm.startAnalysis()
    await flushPromises()
    expect(agentCreate).toHaveBeenCalledTimes(1)

    resolveCreate({ id: 'session-1' })
    await flushPromises()
    // 启动交由工作台负责，进入页面不依赖 start 响应。
    expect(agentStart).not.toHaveBeenCalled()
    expect(replace).toHaveBeenCalledWith('/agent/session-1')
    expect(agentCreate).toHaveBeenCalledTimes(1)

    const record = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((key) => key.startsWith('jingzhu_agent_pending_session'))))
    expect(record).toMatchObject({ id: 'session-1', jdId: 'jd-1', resumeId: 'resume-1' })
    expect(localStorage.getItem('pendingResumeId')).toBeNull()

    wrapper.unmount()
  })

  it('reuses the saved session for the same JD and resume instead of creating another one', async () => {
    routeQuery.jdId = 'jd-1'
    routeQuery.resumeId = 'resume-1'
    routeQuery.skip = '1'
    saveAgentRecovery({ id: 'session-existing', jdId: 'jd-1', resumeId: 'resume-1' })

    const { default: Supplement } = await import('../../src/views/Supplement.vue')
    const wrapper = mount(Supplement)
    await flushPromises()

    expect(agentCreate).not.toHaveBeenCalled()
    expect(replace).toHaveBeenCalledWith('/agent/session-existing')

    wrapper.unmount()
  })

  it('does not reuse a saved session that belongs to other inputs', async () => {
    routeQuery.jdId = 'jd-1'
    routeQuery.resumeId = 'resume-1'
    routeQuery.skip = '1'
    saveAgentRecovery({ id: 'session-other', jdId: 'jd-1', resumeId: 'resume-other' })
    agentCreate.mockResolvedValue({ id: 'session-new' })

    const { default: Supplement } = await import('../../src/views/Supplement.vue')
    const wrapper = mount(Supplement)
    await flushPromises()

    expect(agentCreate).toHaveBeenCalledTimes(1)
    expect(replace).toHaveBeenCalledWith('/agent/session-new')

    wrapper.unmount()
  })
})
