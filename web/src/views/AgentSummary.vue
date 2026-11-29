<template>
  <AppPage
    class="forest-theme summary-theme"
    title="最终结果汇总"
    description="回看每个任务的表达、事实引用与审核状态"
    back
    @back="router.back()"
  >
    <StatusPanel v-if="loading" kind="loading" title="正在加载结果汇总…" />

    <StatusPanel
      v-else-if="notFound"
      kind="error"
      title="汇总不存在或已过期"
      message="该会话可能已过期、被删除，或不属于当前设备。"
      retryable
      action-label="返回历史记录"
      @retry="router.push('/history')"
    />

    <StatusPanel
      v-else-if="error"
      kind="error"
      title="汇总加载失败"
      :message="error.message || '请检查网络后重试。'"
      retryable
      @retry="load"
    />

    <StatusPanel
      v-else-if="!data"
      kind="empty"
      title="暂无可汇总的内容"
      message="会话已创建但还没有持久化的任务结果。"
      retryable
      action-label="返回工作台"
      @retry="openWorkbench()"
    />

    <StatusPanel
      v-else-if="tasks.length === 0"
      kind="empty"
      title="还没有可汇总的任务"
      message="本次会话尚未生成优化任务，可返回工作台查看当前状态。"
      retryable
      action-label="返回工作台"
      @retry="openWorkbench()"
    />

    <div v-else class="summary">
      <!-- 顶部统计条 -->
      <section class="summary-hero" aria-labelledby="summary-title">
        <div class="summary-heading">
          <h2 id="summary-title">{{ data.title || '简历优化会话' }}</h2>
          <p class="summary-time">
            {{ sessionStateLabel(data.state) }} · 更新于 {{ formatDate(data.updatedAt || data.createdAt) || '未知时间' }}
          </p>
        </div>

        <div class="summary-stats" aria-label="任务统计">
          <div class="stat">
            <strong>{{ totals.taskCount }}</strong>
            <span>任务总数</span>
          </div>
          <div class="stat">
            <strong>{{ totals.completedCount }}</strong>
            <span>已完成</span>
          </div>
          <div class="stat">
            <strong>{{ totals.adoptedCount }}</strong>
            <span>已采用</span>
          </div>
          <div class="stat">
            <strong>{{ totals.decisionPendingCount }}</strong>
            <span>待决定</span>
          </div>
        </div>

        <p v-if="totals.decisionPendingCount > 0" class="summary-status-msg">
          {{ totals.decisionPendingCount }} 条候选待决定<span v-if="totals.adoptedCount === 0">，尚无已采用表达。</span><span v-else>，已采用 {{ totals.adoptedCount }} 条表达。</span>
        </p>
        <p v-else-if="totals.adoptedCount > 0" class="summary-status-msg success">
          已采用 {{ totals.adoptedCount }} 条表达。
        </p>
      </section>

      <!-- 两栏布局：左侧任务列表 + 右侧任务详情 -->
      <div class="summary-layout">
        <!-- 左侧任务列表 -->
        <nav class="task-nav" aria-label="岗位任务列表">
          <h3 class="nav-title">岗位任务（{{ tasks.length }}）</h3>
          <div class="task-nav-list">
          <button
            v-for="(task, index) in tasks"
            :key="task.id || `task-${index}`"
            type="button"
            class="task-nav-item"
            :class="{ 'task-nav-item--selected': selectedTask?.id === task.id }"
            :aria-current="selectedTask?.id === task.id ? 'true' : undefined"
            @click="selectTask(task)"
          >
            <span class="task-nav-index">{{ String(index + 1).padStart(2, '0') }}</span>
            <div class="task-nav-content">
              <span class="task-nav-title">{{ task.requirementText || '岗位要求' }}</span>
              <span class="state-pill" :class="`state-pill--${stateTone(task.state)}`">
                {{ taskStateLabel(task.state) }}
              </span>
              <span v-if="task.verificationStatus === 'passed'" class="verification-hint">
                候选审核：已验证
              </span>
              <span v-else-if="task.expressionKind === 'none'" class="verification-hint">
                尚未生成表达
              </span>
            </div>
          </button>
          </div>
          <p v-if="tasks.length > 5" class="scroll-hint">↓ 继续滚动查看其余 {{ tasks.length - 5 }} 项任务</p>
        </nav>

        <div class="summary-main">
          <!-- 右侧任务详情 -->
          <section v-if="selectedTask" class="task-detail" aria-label="当前任务详情">
            <div class="detail-header">
              <h3>任务 {{ selectedTaskIndex + 1 }} · {{ taskStateLabel(selectedTask.state) }}</h3>
              <button type="button" class="workbench-btn" @click="openWorkbench(selectedTask)">
                返回工作台继续处理
              </button>
            </div>

            <!-- 岗位原始要求 -->
            <section class="detail-section jd-section">
              <h4>岗位原始要求（JD）</h4>
              <p class="jd-text">{{ selectedTask.requirementText || '岗位要求' }}</p>
            </section>

            <!-- 候选表达 vs 原始表达/事实依据 -->
            <div class="expression-compare">
              <section class="detail-section candidate-section">
                <div class="section-heading">
                  <h4>候选表达</h4>
                  <span class="kind-pill" :class="`kind-pill--${selectedTask.expressionKind}`">
                    {{ expressionKindLabel(selectedTask.expressionKind) }}
                  </span>
                </div>
                <p v-if="expressionText(selectedTask)" class="task-text">{{ expressionText(selectedTask) }}</p>
                <p v-else class="muted candidate-empty">
                  <svg viewBox="0 0 32 36" fill="none" aria-hidden="true"><path d="M6 2h14l7 8v24H6zM20 2v9h7M11 17h11M11 22h11M11 27h7" /></svg>
                  <span>{{ emptyExpressionHint(selectedTask) }}</span>
                </p>
                <div class="section-footer">
                  <span class="verification-row">
                    <span>审核状态：</span>
                    <span class="verification-pill" :class="`verification-pill--${verificationTone(selectedTask.verificationStatus)}`">
                      {{ verificationLabel(selectedTask.verificationStatus) }}
                    </span>
                  </span>
                  <button
                    v-if="expressionText(selectedTask)"
                    type="button"
                    class="copy-btn"
                    @click="copyTask(selectedTask)"
                  >
                    复制这条表达
                  </button>
                </div>
              </section>

              <div class="compare-arrow" aria-hidden="true">↔</div>

              <section class="detail-section original-section">
                <h4>原始表达 / 事实依据</h4>
                <div v-if="selectedTask.facts?.length" class="fact-refs">
                  <span class="fact-ref-label">事实引用：</span>
                  <span v-for="fact in selectedTask.facts" :key="fact.id" class="fact-ref">
                    {{ fact.id }}
                  </span>
                  <span class="fact-source-label">| 用户提供的材料</span>
                </div>
                <p v-else class="muted">暂无事实引用。</p>
                <p v-if="selectedTask.originalText" class="task-text">{{ selectedTask.originalText }}</p>
                <p v-else class="muted">暂无可用的原始事实。</p>
              </section>
            </div>

            <!-- 风险与验证详情 -->
            <section v-if="selectedTask.risks?.length || selectedTask.validation" class="detail-section risk-section">
              <h4>审核详情</h4>
              <p v-if="selectedTask.validation?.stale" class="risk-note">
                当前文本已再次编辑，之前的验证记录（{{ verificationLabel(selectedTask.validation.safetyStatus) }}）不再适用于新文本。
              </p>
              <p v-if="selectedTask.riskAcknowledged" class="risk-note risk-note--strong">
                已由用户确认保留风险内容；该表达不会标记为"已验证"。
              </p>
              <ul v-if="selectedTask.risks?.length" class="risk-list">
                <li v-for="(risk, riskIndex) in selectedTask.risks" :key="`${risk.type}-${riskIndex}`">
                  <span>{{ risk.type }}</span>
                  <span v-if="risk.message">：{{ risk.message }}</span>
                </li>
              </ul>
              <p v-else class="muted">暂无额外风险提示。</p>
            </section>
          </section>

          <!-- 未选择任务时的占位 -->
          <section v-else class="task-detail task-detail--empty">
            <p class="muted">请从左侧选择一项任务查看详情。</p>
          </section>

          <!-- 右栏底部批量复制 -->
          <section class="batch-bar" aria-label="全部任务 · 批量复制">
            <h3 class="batch-title">全部任务 · 批量复制</h3>
            <div class="batch-actions">
              <button
                type="button"
                class="batch-btn"
                :disabled="adoptedTasks.length === 0"
                @click="copyAdopted"
              >
                复制已采用表达（{{ adoptedTasks.length }}）
              </button>
              <button
                type="button"
                class="batch-btn"
                :disabled="copyableTasks.length === 0"
                @click="copyAll"
              >
                复制全部表达（{{ copyableTasks.length }}）
              </button>
              <p class="batch-scope">全部包含草稿与候选，不含原始事实</p>
            </div>
            <details class="batch-details">
              <summary>
                <span class="batch-details-title">完成口径与复制说明</span>
                <span class="batch-details-preview">
                  已采用、验证通过、风险确认、拒绝、跳过或能力缺口计为已完成；草稿、候选和仍在处理的任务不计入。汇总读取已保存的结果，不会再次调用 AI。
                </span>
              </summary>
              <p>
                “复制已采用表达”只包含采用、验证通过或风险确认后的表达；“复制全部表达”还包含草稿与候选表达，不包含原始事实。风险确认后的表达会保留风险提示。
              </p>
            </details>
          </section>
        </div>
      </div>
    </div>

    <!-- 底部阅读引导条 -->
    <div class="reading-footer">
      <span>阅读：会话结果 → 左侧任务 → 右侧候选与证据对照 → 返回处理</span>
      <span>主按钮：当前任务详情右上</span>
      <span>长证据：保留引用来源，原位展开全文</span>
    </div>
  </AppPage>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'vant'
import { agentSessionApi } from '../api'
import { formatDate } from '../utils/format'
import {
  copyText,
  expressionKindLabel,
  sessionStateLabel,
  taskStateLabel,
  verificationLabel,
} from '../utils/agent'
import AppPage from '../components/ui/AppPage.vue'
import StatusPanel from '../components/ui/StatusPanel.vue'

const route = useRoute()
const router = useRouter()

const data = ref(null)
const loading = ref(true)
const error = ref(null)
const notFound = ref(false)
const selectedTask = ref(null)

const sessionId = computed(() => route.params.id || '')
const tasks = computed(() => (
  Array.isArray(data.value?.tasks) ? data.value.tasks : []
))
const totals = computed(() => {
  const value = data.value?.totals || {}
  return {
    taskCount: value.taskCount ?? data.value?.taskCount ?? 0,
    completedCount: value.completedCount ?? data.value?.completedCount ?? 0,
    adoptedCount: value.adoptedCount ?? 0,
    decisionPendingCount: value.decisionPendingCount ?? 0,
    draftCount: value.draftCount ?? 0,
    incompleteCount: value.incompleteCount ?? 0,
  }
})

const selectedTaskIndex = computed(() => {
  if (!selectedTask.value) return 0
  return tasks.value.findIndex(t => t.id === selectedTask.value.id)
})

function expressionText(task) {
  if (!task) return ''
  if (task.expressionKind === 'candidate' || task.expressionKind === 'candidate_unverified') {
    return task.candidateText || ''
  }
  if (task.expressionKind === 'none') return ''
  return task.currentText || task.candidateText || ''
}

function emptyExpressionHint(task) {
  if (task.decisionPending) return '候选表达仍待你决定。'
  if (['rejected', 'skipped', 'capability_gap'].includes(task.state)) {
    return '该任务已结束，未采用新的表达。'
  }
  return '尚未生成可用表达，可返回工作台继续处理。'
}

function stateTone(state) {
  if (['accepted', 'ready_for_reevaluation'].includes(state)) return 'success'
  if (state === 'completed_with_risk') return 'warning'
  if (['rejected', 'skipped', 'capability_gap'].includes(state)) return 'muted'
  if (['generation_failed', 'verification_failed', 'question_failed', 'parse_failed', 'match_failed'].includes(state)) return 'danger'
  return 'active'
}

function verificationTone(status) {
  if (status === 'passed') return 'success'
  if (status === 'warning') return 'warning'
  if (status === 'blocked') return 'danger'
  if (status === 'unavailable') return 'muted'
  if (status === 'not_generated' || status === 'not_applicable') return 'neutral'
  return 'warning'
}

const adoptedTasks = computed(() => tasks.value
  .filter((task) => task.adopted && expressionText(task)))

const copyableTasks = computed(() => tasks.value
  .filter((task) => expressionText(task)))

function taskCopyBlock(task, { includeKind = false } = {}) {
  const lines = [`【${task.requirementText || '岗位要求'}】`, expressionText(task)]
  if (includeKind) lines.push(`（${expressionKindLabel(task.expressionKind)}）`)
  if (task.expressionKind === 'adopted_with_risk' || task.riskAcknowledged) {
    lines.push('（风险已确认，请自行核对事实后再使用）')
  }
  return lines.filter(Boolean).join('\n\n')
}

async function copyValue(value, successMessage) {
  const copied = await copyText(value)
  showToast(copied ? successMessage : '复制失败，请手动选择文本')
}

function copyTask(task) {
  const text = expressionText(task)
  if (!text) return
  void copyValue(
    text,
    `已复制第 ${tasks.value.indexOf(task) + 1} 条表达`,
  )
}

function copyAdopted() {
  if (!adoptedTasks.value.length) return
  void copyValue(
    adoptedTasks.value.map((task) => taskCopyBlock(task)).join('\n\n'),
    `已复制 ${adoptedTasks.value.length} 条已采用表达`,
  )
}

function copyAll() {
  if (!copyableTasks.value.length) return
  void copyValue(
    copyableTasks.value.map((task) => taskCopyBlock(task, { includeKind: true })).join('\n\n'),
    `已复制 ${copyableTasks.value.length} 条表达`,
  )
}

function selectTask(task) {
  selectedTask.value = task
}

function openWorkbench(task) {
  const query = task?.id ? { task: task.id } : {}
  router.push({ path: `/agent/${sessionId.value}`, query })
}

function isNotFound(value) {
  return value?.status === 404 || value?.code === 'AGENT_SESSION_NOT_FOUND'
}

async function load() {
  const id = sessionId.value
  loading.value = true
  error.value = null
  notFound.value = false
  if (!id) {
    loading.value = false
    notFound.value = true
    return
  }
  try {
    const value = await agentSessionApi.summary(id)
    if (sessionId.value !== id) return
    data.value = value
    // 默认选中第一个任务
    if (value.tasks?.length > 0) {
      selectedTask.value = value.tasks[0]
    }
  } catch (e) {
    if (sessionId.value !== id) return
    if (isNotFound(e)) notFound.value = true
    else error.value = e
  } finally {
    if (sessionId.value === id) loading.value = false
  }
}

onMounted(load)

watch(sessionId, () => {
  data.value = null
  selectedTask.value = null
  void load()
})
</script>

<style scoped src="../styles/agent-summary.css"></style>
