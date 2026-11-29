import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import AnalysisProgressPanel from '../../src/components/agent/AnalysisProgressPanel.vue'

const stages = [
  { key: 'parsing', text: '读取岗位与简历' },
  { key: 'retrieving', text: '查找相关经历' },
  { key: 'judging', text: '判断证据关系' },
]
const render = (progress = {}, state = 'matching', steps = stages) => mount(AnalysisProgressPanel, { props: { progress, state, stages: steps } })

describe('analysis progress presentation', () => {
  it('shows the initial reading stage for a new draft without invented completion', () => {
    const wrapper = render({}, 'draft')
    expect(wrapper.get('h2').text()).toBe('正在读取岗位与简历')
    expect(wrapper.findAll('[aria-current="step"]')).toHaveLength(1)
    expect(wrapper.findAll('.stage-status').map(item => item.text())).toEqual(['进行中', '等待开始', '等待开始'])
    expect(wrapper.text()).toContain('离开页面后，分析会继续运行。')
    expect(wrapper.get('img').attributes('alt')).toBe('')
  })

  it('updates stages and batch details from the server without timers', async () => {
    const wrapper = render({ stage: 'retrieving', message: '正在查找相关经历', batch: 2, batchCount: 5 })
    expect(wrapper.findAll('.stage-status').map(item => item.text())).toEqual(['已完成', '进行中', '等待开始'])
    expect(wrapper.get('h2').text()).toBe('正在查找相关经历')
    expect(wrapper.text()).toContain('本项已处理 2 / 5 批经历')
    await wrapper.setProps({ progress: { stage: 'judging', message: '正在判断证据关系' } })
    expect(wrapper.get('[aria-current="step"]').text()).toContain('判断证据关系')
    expect(wrapper.text()).not.toContain('批经历')
  })

  it('keeps an unknown matching stage neutral instead of claiming completed work', () => {
    const wrapper = render({ stage: 'unknown', message: '正在准备材料' })
    expect(wrapper.findAll('[aria-current="step"]')).toHaveLength(0)
    expect(wrapper.findAll('.stage-status').every(item => item.text() === '等待开始')).toBe(true)
    expect(wrapper.text()).not.toContain('已完成')
  })

  it('preserves the optional supplementary search stage', () => {
    const wrapper = render({ stage: 'supplementary_search' }, 'matching', [...stages, { key: 'supplementary_search', text: '补查未找到证据的要求' }])
    expect(wrapper.get('[aria-current="step"]').text()).toContain('补查未找到证据的要求')
    expect(wrapper.findAll('.stage-status').map(item => item.text())).toEqual(['已完成', '已完成', '已完成', '进行中'])
  })

  it('does not mark all judgments completed or reset supplement history during a per-requirement loop', async () => {
    const steps = stages.map(stage => stage.key === 'judging' ? { ...stage, complete: false } : stage)
    steps.push({ key: 'supplementary_search', text: '补查未找到证据的要求', waitingText: '按需补查' })
    const wrapper = render({ stage: 'supplementary_search' }, 'matching', steps)
    expect(wrapper.findAll('.stage-status').map(item => item.text())).toEqual(['已完成', '已完成', '待继续', '进行中'])
    await wrapper.setProps({ progress: { stage: 'judging', message: '正在判断证据关系（2/3）' } })
    expect(wrapper.findAll('.stage-status').map(item => item.text())).toEqual(['已完成', '已完成', '进行中', '按需补查'])
  })
})
