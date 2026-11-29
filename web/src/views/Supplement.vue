<template>
  <AppPage class="forest-theme workflow-theme supplement-theme" title="补充经历（可选）" description="补充简历之外但可以真实说明的经历" back @back="$router.back()">
    <div class="content reading-column">
      <div class="tip-card" role="note">
        <van-icon name="info-o" aria-hidden="true" />
        <span>如果有简历中未体现的实习、项目、竞赛等经历，可以在这里补充。</span>
      </div>

      <!-- 已有经历列表 -->
      <div v-if="items.length > 0" class="list-section">
        <div
          v-for="(item, idx) in items"
          :key="idx"
          class="item-card"
        >
          <div class="item-header">
            <span class="type-tag">{{ item.type }}</span>
            <button
              type="button"
              class="icon-button tap-target pressable"
              :aria-label="`删除经历：${item.title}`"
              @click="removeItem(idx)"
            >
              <van-icon name="cross" aria-hidden="true" />
            </button>
          </div>
          <div class="item-title">{{ item.title }}</div>
          <div v-if="item.period" class="item-period">{{ item.period }}</div>
          <div v-if="item.description" class="item-desc">{{ item.description }}</div>
          <label class="item-checkbox">
            <input v-model="item.includedInResume" type="checkbox" />
              已在简历中包含
          </label>
        </div>
      </div>

      <!-- 添加新经历 -->
      <form @submit.prevent="addItem" class="add-form" aria-labelledby="supplement-form-title">
        <h2 id="supplement-form-title">添加补充经历</h2>
        <fieldset class="type-options">
          <legend>类型</legend>
          <label v-for="type in ['实习', '项目', '竞赛', '其他']" :key="type" class="type-option" :class="{ 'is-selected': form.type === type }">
            <input v-model="form.type" type="radio" name="experience-type" :value="type" />
            {{ type }}
          </label>
        </fieldset>
        <label class="form-field" for="supplement-title">
          <span>标题</span>
          <input id="supplement-title" v-model="form.title" required placeholder="例如：某公司产品实习 / 用户研究项目" />
        </label>
        <label class="form-field" for="supplement-period">
          <span>时间</span>
          <input id="supplement-period" v-model="form.period" placeholder="例如：2024.06 – 2024.09" />
        </label>
        <label class="form-field" for="supplement-description">
          <span>描述</span>
          <textarea id="supplement-description" v-model="form.description" rows="4" placeholder="简单描述这段经历中你做了什么，以及真实的结果。"></textarea>
        </label>
        <button class="add-button pressable" type="submit"><span aria-hidden="true">＋ </span>添加这条经历</button>
      </form>

      <!-- 底部操作 -->
      <div class="actions">
        <van-button
          type="primary"
          block
          round
          :loading="saving || analysisStarting"
          :disabled="saving || analysisStarting"
          @click="saveAndAnalyze"
        >
          {{ items.length > 0 ? '保存并开始分析' : '跳过，直接分析' }}
        </van-button>
        <p v-if="items.length === 0" class="input-hint">没有需要补充的经历，也可以直接开始分析</p>
      </div>
    </div>
  </AppPage>
</template>

<script setup>
import { ref, onMounted, computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'vant'
import { supplementApi, agentSessionApi } from '../api'
import { events } from '../utils/analytics'
import { findAgentRecovery, saveAgentRecovery } from '../utils/agentRecovery'
import AppPage from '../components/ui/AppPage.vue'

const route = useRoute()
const router = useRouter()

// 先从 query 取，刷新丢失时从 localStorage 恢复
const resumeId = computed(() => route.query.resumeId || localStorage.getItem('pendingResumeId') || '')
const jdId = computed(() => route.query.jdId || localStorage.getItem('pendingJdId') || '')
const skipSupplement = computed(() => route.query.skip === '1')
// 用户明确要求重新开始时，不再复用同输入的旧会话
const forceFresh = computed(() => route.query.fresh === '1')

const items = ref([])
const saving = ref(false)
const analysisStarting = ref(false)

const form = ref({
  type: '实习',
  title: '',
  period: '',
  description: '',
})

// 如果标记了跳过，直接开始分析
onMounted(() => {
  if (skipSupplement.value && resumeId.value && jdId.value) {
    saving.value = true
    startAnalysis().finally(() => {
      saving.value = false
    })
  }
})

function addItem() {
  if (!form.value.title.trim()) {
    showToast('请输入标题')
    return
  }
  items.value.push({ ...form.value })
  form.value.title = ''
  form.value.period = ''
  form.value.description = ''
  showToast('已添加')
}

function removeItem(idx) {
  items.value.splice(idx, 1)
}

async function saveAndAnalyze() {
  if (saving.value || analysisStarting.value) return
  if (!resumeId.value || !jdId.value) {
    showToast('数据不完整，请重新开始')
    return
  }

  saving.value = true
  try {
    const hasSupplements = items.value.length > 0
    // 必须先保存补充经历：保存失败时不创建会话，避免用户误以为内容已参与分析。
    if (hasSupplements) {
      try {
        await supplementApi.upsert(resumeId.value, items.value)
      } catch (e) {
        showToast('补充经历保存失败: ' + e.message)
        return
      }
    }
    // 有新补充经历时创建新会话，确保快照冻结的是刚保存的内容；
    // 没有补充内容时才复用同一 JD/Resume 的未完成会话。
    await startAnalysis({ reuseRecovery: !hasSupplements })
  } finally {
    saving.value = false
  }
}

async function startAnalysis({ reuseRecovery = true } = {}) {
  if (analysisStarting.value) return
  analysisStarting.value = true
  try {
    // 同一设备、同一 JD/Resume 已有未完成会话时继续使用它，避免重复创建。
    const recovery = forceFresh.value || !reuseRecovery
      ? null
      : findAgentRecovery({ jdId: jdId.value, resumeId: resumeId.value })
    let sessionId = recovery?.id
    let created = false

    if (!sessionId) {
      const res = await agentSessionApi.create(jdId.value, resumeId.value)
      sessionId = res.id
      created = true
      saveAgentRecovery({ id: sessionId, jdId: jdId.value, resumeId: resumeId.value })
    }

    if (created) events.analysisStarted()
    // 清理输入页的暂存数据；会话恢复信息独立保存，供启动失败后继续使用。
    localStorage.removeItem('pendingResumeId')
    localStorage.removeItem('pendingJdId')
    showToast(created ? '分析任务已创建' : '继续上次未完成的分析')
    // 立即进入工作台，由工作台加载服务端状态并启动/等待/恢复任务。
    await router.replace(`/agent/${sessionId}`)
  } catch (e) {
    showToast('启动分析失败: ' + e.message)
  } finally {
    analysisStarting.value = false
  }
}
</script>

<style scoped src="../styles/workflow-page.css"></style>
<style scoped>

.supplement-theme :deep(.app-page__main) { max-width: 914px; }
.content.reading-column { width: 100%; min-width: 0; }
.tip-card { display: flex; align-items: flex-start; gap: 12px; padding: 16px 20px; margin-bottom: 20px; background: var(--surface-selected); border-radius: 5px; font-size: 16px; line-height: 1.7; }
.tip-card .van-icon { font-size: 24px; flex-shrink: 0; margin-top: 2px; }
.add-form { padding: 28px; background: var(--surface-content); border: 1px solid var(--border-strong); border-radius: 5px; }
.add-form h2 { margin: 0 0 20px; font-size: 24px; line-height: 1.4; }
.type-options { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; padding: 0; margin: 0 0 16px; border: 0; min-width: 0; }
.type-options legend { padding: 0; margin-bottom: 8px; font-size: 16px; font-weight: 600; }
.type-option { display: flex; align-items: center; gap: 12px; min-height: 48px; padding: 10px 16px; border: 1px solid var(--border-strong); border-radius: 5px; cursor: pointer; }
.type-option.is-selected { background: var(--surface-selected); border-color: var(--color-primary); }
.type-option input, .item-checkbox input { width: 20px; height: 20px; min-block-size: 20px; margin: 0; accent-color: var(--color-primary); flex-shrink: 0; }
.form-field { display: grid; gap: 8px; margin-bottom: 16px; min-width: 0; font-size: 16px; font-weight: 600; }
.form-field input, .form-field textarea { width: 100%; min-width: 0; padding: 12px 14px; border: 1px solid var(--border-strong); border-radius: 5px; background: var(--surface-content); color: var(--text-primary); font-weight: 400; line-height: 1.7; }
.form-field textarea { min-height: 112px; resize: vertical; }
.form-field input::placeholder, .form-field textarea::placeholder { color: var(--text-disabled); opacity: 1; }
.add-button { width: 100%; min-height: 48px; padding: 10px 16px; color: var(--color-primary); background: var(--surface-content); border: 1px solid var(--border-strong); border-radius: 5px; font-weight: 600; cursor: pointer; }
.actions { margin-top: 24px; }
.actions :deep(.van-button) { min-height: 56px; border-radius: 5px; font-size: 18px; font-weight: 650; }
.input-hint { margin: 10px 0 0; text-align: center; color: var(--text-secondary); font-size: 14px; line-height: 1.7; }
.list-section { display: grid; gap: 12px; margin-bottom: 20px; }
.item-card { padding: 20px; background: var(--surface-content); border: 1px solid var(--border-subtle); border-radius: 5px; overflow-wrap: anywhere; }
.item-header { display: flex; justify-content: space-between; align-items: center; gap: 16px; }
.type-tag { padding: 3px 10px; background: var(--surface-selected); border-radius: 4px; font-size: 14px; }
.icon-button { display: inline-grid; place-items: center; padding: 0; border: 1px solid var(--border-subtle); border-radius: 5px; background: transparent; color: var(--color-danger); cursor: pointer; }
.item-title { margin-top: 8px; font-size: 18px; font-weight: 600; }
.item-period { margin-top: 4px; font-size: 14px; color: var(--text-secondary); }
.item-desc { margin-top: 8px; font-size: 16px; line-height: 1.75; white-space: pre-wrap; }
.item-checkbox { display: flex; align-items: center; gap: 10px; min-height: 44px; margin-top: 12px; font-size: 14px; cursor: pointer; }
@media (max-width: 599px) {
  .tip-card { padding: 14px; font-size: 14px; }
  .add-form { padding: 20px 16px; }
  .add-form h2 { font-size: 21px; }
  .type-options { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .type-option { min-height: 48px; }
  .actions :deep(.van-button) { min-height: 52px; font-size: 16px; }
  .item-card { padding: 16px; }
}
</style>
