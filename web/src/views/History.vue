<template>
  <AppPage
    class="forest-theme workflow-theme history-page"
    title="历史记录"
    description="回看、命名和管理岗位匹配分析与证据优化记录。"
    back
    @back="router.back()"
  >

    <div class="retention-note" role="note">
      <van-icon name="clock-o" aria-hidden="true" />
      <div>
        <p>记录自创建起保留 7 天，材料自导入起满 7 天且无记录引用时清理。</p>
        <p>服务启动及每 24 小时执行清理。删除本次记录及独占材料，共享材料保留。</p>
      </div>
    </div>
    <StatusPanel v-if="loading" kind="loading" title="正在加载历史记录" />

    <StatusPanel
      v-else-if="error"
      kind="error"
      title="历史记录加载失败"
      :message="error.message || '请检查网络后重试。'"
      retryable
      @retry="loadList"
    />

    <StatusPanel
      v-else-if="list.length === 0"
      kind="empty"
      title="还没有分析或优化记录"
      message="完成一次岗位匹配分析或证据优化后，记录会出现在这里。"
    />

    <section v-else aria-labelledby="history-list-title">
    <h2 id="history-list-title">全部记录</h2>
    <div class="list">
      <div v-for="item in list" :key="entityKey(item)" class="history-card">
        <button
          class="history-row__open"
          type="button"
          :aria-label="item.type === 'agent' ? `打开优化会话：${item.title || '简历优化会话'}` : `打开分析：${item.name}`"
          @click="openItem(item)"
        >
          <div class="card-left">
            <span class="card-name">
              <span class="type-pill">{{ item.type === 'agent' ? '优化会话' : '匹配分析' }}</span>
              {{ item.type === 'agent' ? (item.title || '简历优化会话') : item.name }}
            </span>
            <div class="card-meta">
              {{ item.company }}<span v-if="item.company && item.position"> · </span>{{ item.position }}
            </div>
            <div class="card-time">{{ formatDate(item.updatedAt || item.createdAt) }}</div>
          </div>
          <div class="card-right">
            <template v-if="item.type === 'agent'">
              <div class="agent-state">{{ sessionStateLabel(item.state) }}</div>
              <div class="agent-progress">{{ taskProgress(item).text }}</div>
            </template>
            <template v-else>
              <div class="score-num" :class="{ 'score-warning': item.score >= 60 && item.score < 75, 'score-risk': item.score < 60 }">{{ item.score }}</div>
              <div class="score-grade" :class="{ 'score-warning': item.score >= 60 && item.score < 75, 'score-risk': item.score < 60 }">{{ item.grade }}</div>
            </template>
          </div>
        </button>
        <div class="history-row__actions">
          <button
            v-if="item.type === 'agent'"
            class="summary-btn"
            type="button"
            :aria-label="`查看优化汇总：${item.title || '简历优化会话'}`"
            @click="openSummary(item)"
          >
            汇总
          </button>
            <button
              v-if="item.type !== 'agent'"
              class="edit-btn"
              type="button"
              :aria-label="`重命名分析：${item.name}`"
              @click="startEdit(item)"
            >
              重命名
            </button>
            <button
              class="card-delete"
              type="button"
              :aria-label="item.type === 'agent' ? `删除优化会话：${item.title || '简历优化会话'}` : `删除分析：${item.name}`"
              @click="confirmDelete(item)"
            >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M3 4h10M6 4V2.5a.5.5 0 01.5-.5h3a.5.5 0 01.5.5V4M13 4v9.5a.5.5 0 01-.5.5h-9a.5.5 0 01-.5-.5V4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>
              <path d="M6.5 7v4M9.5 7v4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>
            </svg>
            删除
            </button>
        </div>
      </div>
    </div>
    <p class="history-footnote">记录中的材料与表达以实际会话为准</p>
    </section>

    <!-- 编辑名称弹窗 -->
    <van-dialog
      class="forest-theme history-dialog"
      v-model:show="showEdit"
      title="修改名称"
      show-cancel-button
      :before-close="handleEditClose"
    >
      <van-field
        v-model="editName"
        placeholder="例如：投递字节跳动前端岗"
        maxlength="50"
        clearable
        autofocus
      />
    </van-dialog>
  </AppPage>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { showToast, showConfirmDialog } from 'vant'
import { agentSessionApi, historyApi } from '../api'
import { formatDate } from '../utils/format'
import {
  entityKey,
  sessionStateLabel,
  sortByRecent,
  taskProgress,
} from '../utils/agent'
import { events } from '../utils/analytics'
import { useRouter } from 'vue-router'
import AppPage from '../components/ui/AppPage.vue'
import StatusPanel from '../components/ui/StatusPanel.vue'

const router = useRouter()

const list = ref([])
const loading = ref(true)
const error = ref(null)
const showEdit = ref(false)
const editName = ref('')
const editingItem = ref(null)

onMounted(async () => {
  await loadList()
})

async function loadList() {
  loading.value = true
  error.value = null
  try {
    const [analysisRes, agentRes] = await Promise.all([
      historyApi.list({ page: 1, pageSize: 100 }),
      agentSessionApi.list({ page: 1, pageSize: 100 }),
    ])
    const analyses = (analysisRes.list || []).map((item) => ({ ...item, type: 'analysis' }))
    const agents = (agentRes.list || []).map((item) => ({ ...item, type: 'agent' }))
    list.value = [...analyses, ...agents].sort(sortByRecent)
  } catch (e) {
    error.value = e
  } finally {
    loading.value = false
  }
}

function openItem(item) {
  router.push(item.type === 'agent' ? `/agent/${item.id}` : `/result/${item.id}`)
}

function openSummary(item) {
  router.push(`/agent/${item.id}/summary`)
}

function startEdit(item) {
  editingItem.value = item
  editName.value = item.name
  showEdit.value = true
}

async function handleEditClose(action) {
  if (action === 'confirm') {
    if (!editName.value.trim()) {
      showToast('名称不能为空')
      return false
    }
    return await saveName()
  }
  return true
}

async function saveName() {
  if (!editingItem.value || !editName.value.trim()) return false

  try {
    await historyApi.updateName(editingItem.value.id, editName.value.trim())
    editingItem.value.name = editName.value.trim()
    events.historyRenamed()
    showToast('已更新')
    return true
  } catch (e) {
    showToast('更新失败: ' + e.message)
    return false
  }
}

function confirmDelete(item) {
  showConfirmDialog({
    className: 'forest-theme history-dialog',
    confirmButtonColor: '#A63D32',
    cancelButtonColor: '#49594F',
    title: '确认删除',
    message: '删除本次记录的结果、快照和内嵌事实及属于你的独占材料；其他记录引用的共享材料继续保留。',
  }).then(async () => {
    try {
      await (item.type === 'agent' ? agentSessionApi : historyApi).remove(item.id)
      list.value = list.value.filter((i) => entityKey(i) !== entityKey(item))
      events.historyDeleted()
      showToast('已删除')
    } catch (e) {
      showToast('删除失败: ' + e.message)
    }
  }).catch(() => {
    // 取消删除
  })
}
</script>

<style scoped src="../styles/workflow-page.css"></style>
<style scoped>

.retention-note { display: flex; align-items: center; gap: 20px; margin: 0 0 28px; padding: 20px 24px; background: var(--surface-selected); border-radius: 5px; }
.retention-note > .van-icon { flex-shrink: 0; font-size: 28px; }
.retention-note p { margin: 0; font-size: 14px; line-height: 1.8; }
#history-list-title { margin: 0 0 20px; font-size: 27px; }
.list { background: var(--surface-content); border: 1px solid var(--border-strong); border-radius: 7px; }
.history-card { display: flex; align-items: center; min-width: 0; padding: 24px 28px; gap: 24px; }
.history-card + .history-card { border-top: 1px solid var(--border-subtle); }
.history-row__open { display: flex; flex: 1; align-items: center; justify-content: space-between; gap: 24px; min-width: 0; min-height: 84px; padding: 0; color: inherit; text-align: left; border: 0; background: transparent; cursor: pointer; }
.history-row__open:hover .card-name { color: var(--color-primary); text-decoration: underline; text-underline-offset: 4px; }
.card-left { min-width: 0; flex: 1; overflow-wrap: anywhere; }
.card-name { display: block; color: var(--text-primary); font-size: 20px; line-height: 1.5; font-weight: 650; }
.type-pill { display: inline-block; margin: 0 12px 4px 0; padding: 3px 10px; background: var(--surface-selected); color: var(--color-primary); border-radius: 4px; font-size: 14px; font-weight: 500; vertical-align: middle; }
.card-meta, .card-time { margin-top: 4px; color: var(--text-secondary); font-size: 14px; line-height: 1.65; }
.card-right { flex-shrink: 0; width: 152px; border-left: 1px solid var(--border-subtle); padding-left: 24px; text-align: left; }
.agent-state { display: inline-block; padding: 3px 10px; color: var(--text-secondary); background: var(--surface-selected); border-radius: 4px; font-size: 14px; }
.agent-progress { margin-top: 8px; font-size: 14px; color: var(--text-secondary); }
.score-num { font-size: 36px; line-height: 1.25; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--color-primary); }
.score-grade { margin-top: 4px; font-size: 14px; color: var(--color-primary); }
.score-warning { color: var(--color-warning); }
.score-risk { color: var(--color-danger); }
.history-row__actions { display: flex; align-items: center; gap: 12px; flex-shrink: 0; border-left: 1px solid var(--border-subtle); padding-left: 24px; }
.summary-btn, .edit-btn, .card-delete { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-width: 80px; min-height: 48px; padding: 10px 14px; color: var(--color-primary); border: 1px solid var(--border-strong); background: transparent; border-radius: 5px; font-size: 16px; font-weight: 600; cursor: pointer; }
.card-delete { color: var(--color-danger); }
.history-footnote { margin: 24px 0 0; font-size: 14px; color: var(--text-secondary); }
:global(.history-dialog.forest-theme) { --van-dialog-confirm-button-text-color: #2c5b48; --van-dialog-cancel-button-text-color: #49594f; --van-dialog-header-font-weight: 650; --van-field-label-color: #49594f; background: #fff; border: 1px solid #9bad9b; border-radius: 7px; color: #173d35; }
:global(.history-dialog .van-button:focus-visible), :global(.history-dialog input:focus-visible) { outline: 2px solid #2c5b48; outline-offset: -3px; }
:global(.history-dialog .van-field) { padding: 20px 24px; }
@media (max-width: 1099px) {
  .history-card { padding: 20px; gap: 16px; }
  .history-row__open { gap: 16px; }
  .card-right { width: 116px; padding-left: 16px; }
  .history-row__actions { flex-direction: column; padding-left: 16px; gap: 8px; }
}
@media (max-width: 599px) {
  .retention-note { align-items: flex-start; gap: 12px; padding: 16px; margin-bottom: 24px; }
  .retention-note > .van-icon { font-size: 22px; margin-top: 3px; }
  #history-list-title { font-size: 23px; margin-bottom: 16px; }
  .history-card { flex-direction: column; align-items: stretch; padding: 20px 16px; gap: 16px; }
  .history-row__open { align-items: flex-start; flex-direction: column; gap: 12px; }
  .card-name { font-size: 18px; }
  .type-pill { display: table; margin-bottom: 8px; }
  .card-right { display: flex; align-items: center; gap: 12px; width: 100%; padding: 0; border: 0; }
  .agent-progress, .score-grade { margin: 0; }
  .score-num { font-size: 28px; }
  .history-row__actions { flex-direction: row; justify-content: flex-end; border: 0; border-top: 1px solid var(--border-subtle); padding: 12px 0 0; }
  .summary-btn, .edit-btn, .card-delete { min-height: 44px; font-size: 14px; }
}
</style>
