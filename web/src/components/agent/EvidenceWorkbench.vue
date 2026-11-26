<template>
  <AppPage title="证据匹配工作台" description="看清经历依据，逐条完善岗位表达" back @back="router.back()">
    <template #actions>
      <div v-if="!analyzing && !failed" class="toolbar">
        <p>共 {{ session.tasks.length }} 条岗位要求 · {{ completedCount }} 条已处理</p>
        <RouterLink :to="`/agent/${id}/summary`">查看结果汇总 →</RouterLink>
      </div>
    </template>
    <div class="workbench-content">
      <p v-if="error" role="alert" class="error-banner">{{ error }} <button @click="refresh">重新加载</button></p>
      <section v-if="analyzing || failed" class="panel progress" aria-live="polite">
        <template v-if="analyzing">
          <p class="eyebrow">正在分析你的材料</p>
          <h2>{{ session.analysisProgress?.message || '正在读取岗位与简历' }}</h2>
          <ol class="stages">
            <li v-for="stage in stages" :key="stage.key" :class="{ current: session.analysisProgress?.stage === stage.key }">{{ stage.text }}</li>
          </ol>
          <p v-if="session.analysisProgress?.batchCount">本项已处理 {{ session.analysisProgress.batch }} / {{ session.analysisProgress.batchCount }} 批经历</p>
          <p class="muted">完成全部分析后即可操作。离开页面后，分析会继续运行。</p>
        </template>
        <template v-else>
          <p class="eyebrow">分析未完成</p>
          <h2>「{{ failedStageLabel }}」没有完成，已完成的步骤会保留。</h2>
          <p role="alert">{{ analysisErrorText }}</p>
          <p v-if="finishedCount !== null" class="muted">已完成 {{ finishedCount }} / {{ session.tasks.length }} 条岗位要求。</p>
          <button class="primary" :disabled="retrying" @click="start">{{ retrying ? '正在重试…' : '重试分析' }}</button>
        </template>
      </section>
      <template v-else>
        <div class="main-layout">
        <section v-if="task" class="conclusion-strip" aria-label="当前要求结论">
          <span class="strip-label">当前选中：要求 {{ taskIndex + 1 }}</span>
          <span class="relation" :data-relation="task.relation">{{ label(task.relation) }}</span>
          <p class="strip-reason">{{ task.overallJudgment?.reason }}</p>
        </section>
        <div class="workspace">
          <nav class="requirements" aria-label="岗位要求列表">
            <h3 class="column-title">岗位要求（共 {{ session.tasks.length }} 条）</h3>
            <button v-for="(item, index) in session.tasks" :key="item.id" class="requirement-card" :class="{ selected: task?.id === item.id }" :aria-current="task?.id === item.id ? 'true' : undefined" @click="selectTask(item.id)">
              <span class="req-index">{{ String(index + 1).padStart(2, '0') }}</span>
              <strong class="req-title">{{ requirement(item).sourceText }}</strong>
              <span class="relation" :data-relation="item.relation">{{ label(item.relation) }}</span>
              <span v-if="done(item)" class="muted req-done">已处理</span>
            </button>
            <p v-if="session.tasks.length > 3" class="muted scroll-hint">↓ 继续滚动查看更多要求</p>
          </nav>
          <section v-if="task" ref="detailElement" class="detail-middle" aria-label="岗位依据与证据">
            <section class="panel">
              <h3>岗位依据</h3>
              <div class="basis-card">
                <p class="eyebrow">要求 {{ taskIndex + 1 }}</p>
                <h2>{{ requirement(task).sourceText }}</h2>
              </div>
              <p v-if="supportedAspects.length" class="aspect-row"><span class="aspect-label">支持：</span><span>{{ supportedAspects.map(a => a.text).join('；') }}</span></p>
              <p v-if="unsupportedAspects.length" class="aspect-row"><span class="aspect-label">尚不支持：</span><span>{{ unsupportedAspects.map(a => a.text).join('；') }}</span></p>
            </section>
            <section class="panel evidence-list">
              <h3>相关经历（共 {{ evidence.length }} 条）</h3>
              <p v-if="!visibleEvidence.length" class="muted">当前简历未找到相关支持。你可以补充、手动选择已有经历或跳过。</p>
              <article v-for="item in visibleEvidence" :key="item.unit.id" class="evidence" :class="{ open: evidenceOpen(item) }">
                <button type="button" class="evidence-toggle" :aria-expanded="evidenceOpen(item) ? 'true' : 'false'" @click="toggleEvidence(item)">
                  <span class="caret" aria-hidden="true">{{ evidenceOpen(item) ? '▼' : '▶' }}</span>
                  <strong>{{ item.unit.projectName || '本任务补充' }}</strong>
                  <span v-if="item.unit.timeText" class="muted evidence-time">{{ item.unit.timeText }}</span>
                  <span class="relation" :data-relation="item.judgment.relation">{{ label(item.judgment.relation) }}</span>
                </button>
                <div v-if="evidenceOpen(item)" class="evidence-body">
                  <p class="muted">{{ item.unit.roleText }} {{ item.unit.timeText }}</p>
                  <p class="evidence-label">原文：</p>
                  <blockquote>{{ item.unit.sourceText }}</blockquote>
                  <p class="evidence-label">证据判断：</p>
                  <p>{{ item.judgment.reason }}</p>
                  <p v-if="item.judgment.transferExplanation" class="muted">迁移依据与边界：{{ item.judgment.transferExplanation }}</p>
                  <p v-if="item.judgment.supportedAspectIds?.length" class="muted">支持：{{ aspectText(item.judgment.supportedAspectIds) }}</p>
                  <p v-if="item.judgment.missingAspectIds?.length" class="muted">尚不支持：{{ aspectText(item.judgment.missingAspectIds) }}</p>
                  <div class="evidence-links">
                    <button type="button" class="linklike" @click="toggleEvidence(item)">收起原文</button>
                    <details v-if="item.unit.sourceSpans?.length"><summary>查看原文位置</summary><p v-for="(span, i) in item.unit.sourceSpans" :key="i">字符 {{ span.start }}—{{ span.end }}：{{ session.inputSnapshot?.resumeText?.slice(span.start, span.end) }}</p></details>
                  </div>
                </div>
              </article>
              <button v-if="evidence.length > 3" class="secondary" @click="expanded = !expanded">{{ expanded ? '收起其他经历' : `查看其他相关经历（${evidence.length - 3}）` }}</button>
              <details class="manual-selection"><summary>手动选择已有经历进行评估</summary>
                <p class="muted">只评估你选定的原文，不增加或重置召回轮次。</p>
                <label v-for="unit in session.documentUnits" :key="unit.id" class="check-row"><input v-model="manualIds" type="checkbox" :value="unit.id" /> <span>{{ unit.projectName }}：{{ unit.sourceText }}</span></label>
                <button :disabled="busy || !manualIds.length" @click="command('evidence-selection', { unitIds: manualIds })">评估选定经历</button>
              </details>
            </section>
            <section class="panel">
              <h3>分析记录</h3>
              <ul class="analysis-log">
                <li>首轮已评估 {{ task.retrieval?.round1?.candidateUnitIds?.length || 0 }} 条；{{ secondRoundText }}</li>
                <li v-if="task.overallJudgment?.evidenceUnitIds?.length > 3">另有 {{ task.overallJudgment.evidenceUnitIds.length - 3 }} 条证据参与整体判断，可在上方展开查看。</li>
              </ul>
            </section>
          </section>
          <aside v-if="task" class="detail-actions" aria-label="当前要求的表达">
            <h3 class="column-title">当前要求的表达</h3>
            <section class="panel">
              <h3>选择修改对象</h3><p class="muted">每次只改写一条原文；其他同项目事实可以作为依据。</p>
              <p v-if="recommended">建议先看「{{ recommended.projectName }}」中的这条：{{ recommended.sourceText }}。它与当前要求有关，可以补足具体表达；若原文已经足够，可直接保持原文。</p>
              <label for="target-unit">需要修改或保留的原文</label>
              <select id="target-unit" :value="task.selectedTargetUnitId || ''" :disabled="busy" @change="command('select', { targetUnitId: $event.target.value })">
                <option value="" disabled>请选择一条简历原文</option><option v-for="unit in session.documentUnits" :key="unit.id" :value="unit.id">{{ unit.projectName }}：{{ unit.sourceText }}</option>
              </select>
              <blockquote v-if="target">{{ target.sourceText }}</blockquote>
            </section>
            <section class="panel">
              <h3>补充关键经历</h3>
              <div v-if="task.currentQuestion && !task.supplementationPaused" class="question-context">
                <p class="eyebrow">追问（{{ task.effectiveRounds || 0 }}/3）</p>
                <p>{{ task.currentQuestion }}</p>
                <p class="muted">针对「{{ target?.projectName || '当前选择' }}」的关键信息缺口</p>
              </div>
              <p v-else-if="task.supplementationPaused">{{ task.effectiveRounds >= 3 ? '追问次数已达上限。' : '自动追问已停止。' }}你仍可主动补充，不会重新开启召回或追问额度。</p>
              <p class="muted">补充针对选定原文所属项目；根据你的回答整理，可编辑，无需逐条确认。</p>
              <textarea v-model="answer" aria-label="补充经历" rows="3" :disabled="busy || !target" placeholder="说明你本人具体做了什么，保留团队、课程或估算等限定" />
              <div class="actions">
                <button :disabled="busy || !answer.trim() || !target" @click="submitAnswer">{{ task.supplementationPaused ? '主动补充经历' : '提交补充' }}</button>
                <button :disabled="busy" @click="command('answers', { action: 'pause' })">暂不补充</button>
              </div>
              <div v-if="!task.supplementationPaused && target" class="actions">
                <button :disabled="busy" @click="command('answers', { answer: '没有做过' })">没有做过</button>
                <button :disabled="busy" @click="command('answers', { answer: '记不清' })">记不清</button>
              </div>
              <div v-if="localFacts.length" class="local-facts-list">
                <p class="eyebrow">根据你的回答整理</p>
                <details v-for="fact in localFacts" :key="fact.id" class="local-fact" open>
                  <summary>{{ fact.isDenial ? '已确认没有做过' : '补充事实' }}：{{ fact.action?.slice(0, 50) || fact.sourceText.slice(0, 50) }}</summary>
                  <p class="muted">原文：{{ fact.sourceText }}</p>
                  <template v-if="!fact.isDenial">
                    <label :for="`edit-${fact.id}`">编辑整理结果</label>
                    <textarea :id="`edit-${fact.id}`" :value="factEdits[fact.id] ?? fact.sourceText" :aria-label="`编辑补充 ${fact.id}`" @input="factEdits[fact.id] = $event.target.value" rows="2" />
                    <button :disabled="busy" @click="editFact(fact)">保存本任务修正</button>
                  </template>
                </details>
              </div>
              <details v-if="task.questionHistory?.length" class="answer-history">
                <summary>查看追问历史（{{ task.questionHistory.length }} 轮）</summary>
                <div v-for="(item, i) in task.questionHistory" :key="i" class="history-item">
                  <p class="muted">第 {{ i + 1 }} 轮 · {{ qualityLabel(item.quality) }}</p>
                  <p v-if="item.question">问：{{ item.question }}</p>
                  <p>答：{{ item.answer }}</p>
                </div>
              </details>
            </section>
            <section class="panel">
              <p v-if="busy" role="status">正在处理，请稍候…</p>
              <p v-if="task.operation?.status === 'failed'" role="alert">{{ task.operation.error?.message }} <button @click="command('retry')">重试该步骤</button></p>
              <p v-if="operationExpired" role="alert">上次处理已中断。<button @click="command('retry')">恢复该步骤</button></p>
              <div class="actions">
                <button class="primary" :disabled="busy || !canGenerate" @click="command('generate')">
                  {{ task.generationAttempts ? `重新生成（${task.generationAttempts}/3）` : '生成候选表达' }}
                </button>
                <button :disabled="busy || !target" @click="decide('keep_original')">保持原文</button>
                <button :disabled="busy" @click="decide('skipped')">跳过此要求</button>
              </div>
              <p v-if="!canGenerate" class="muted">{{ target ? '请选择有明确支持的经历或补充关键事实；已用完生成次数时可编辑现有表达。' : '先选择一条需要修改的原文。' }}</p>
              <template v-if="task.candidate">
                <div class="candidate-card" :class="`verification-${task.candidate.verification?.status}`">
                  <blockquote class="candidate">{{ task.candidate.text }}</blockquote>
                  <div class="verification-status">
                    <span class="status-badge" :data-status="task.candidate.verification?.status">{{ verificationLabel(task.candidate.verification?.status) }}</span>
                    <span v-if="task.candidate.contentSource === 'user_edited'" class="muted">个人编辑</span>
                  </div>
                  <p v-if="task.candidate.rationale" class="muted">改动依据：{{ task.candidate.rationale }}</p>
                  <ul v-if="task.candidate.verification?.findings?.length" class="findings-list">
                    <li v-for="(finding, i) in task.candidate.verification.findings" :key="i">{{ finding.message || finding.type }}</li>
                  </ul>
                  <ul v-if="task.candidate.limitations?.length" class="limitations-list">
                    <li v-for="limitation in task.candidate.limitations" :key="limitation">{{ limitation }}</li>
                  </ul>
                </div>
                <details v-if="task.candidate.claims?.length"><summary>查看事实来源与主张引用</summary>
                  <div v-for="(claim, i) in task.candidate.claims" :key="i" class="claim-item">
                    <p>「{{ claim.text }}」</p>
                    <p class="muted">依据：{{ claim.factRefs.map(ref => candidateFactText(ref)).filter(Boolean).join('；') || '未找到引用事实' }}</p>
                  </div>
                </details>
                <div class="actions">
                  <button class="primary" :disabled="busy || !adoptable || editing" @click="decide('accepted')">采用这条表达</button>
                  <button :disabled="busy" @click="beginEdit">编辑后检查</button>
                  <button :disabled="busy" @click="decide('rejected')">拒绝候选</button>
                </div>
                <p v-if="!adoptable && task.candidate.verification?.status === 'blocked'" class="muted warning-text">当前候选存在无依据主张，不可直接采用。请编辑修正或重新生成。</p>
                <p v-if="!adoptable && task.candidate.verification?.status === 'unavailable'" class="muted">审核未完成，无法确认安全性。可重试或手动编辑。</p>
              </template>
              <div v-if="editing" class="editor">
                <label for="expression-edit">编辑候选（新文本需重新检查）</label>
                <textarea id="expression-edit" v-model="editedText" rows="4" />
                <div class="actions">
                  <button :disabled="busy || !editedText.trim()" @click="checkEdit">检查编辑文本</button>
                  <button @click="editing = false">取消编辑</button>
                </div>
              </div>
              <div v-if="task.selectedExpression" class="selected-expression">
                <h4>{{ task.selectedExpression.contentSource === 'original' ? '已保持原文' : '已采用表达' }}</h4>
                <p v-if="task.selectedExpression.contentSource === 'user_edited' && task.selectedExpression.verification?.status !== 'passed'" class="muted warning-text">个人编辑，未通过事实审核</p>
                <p class="copyable">{{ task.selectedExpression.text }}</p>
                <button @click="copy(task.selectedExpression.text)">复制当前表达</button>
                <p class="muted">此结果仅保存到当前要求，不回写原简历。</p>
              </div>
              <p v-if="copyHint" role="status">{{ copyHint }}</p>
            </section>
          </aside>
        </div>
        </div>
      </template>
    </div>
  </AppPage>
</template>

<script setup>
import { computed, onMounted, onBeforeUnmount, ref, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppPage from '../ui/AppPage.vue'
import { agentSessionApi } from '../../api'
import { copyText, verificationLabel } from '../../utils/agent'
import { clearAgentRecovery } from '../../utils/agentRecovery'
const props = defineProps({ initialSession: { type: Object, required: true } })
const route = useRoute(), router = useRouter()
const id = String(route.params.id)
const session = ref(props.initialSession), selectedId = ref(route.query.task || ''), error = ref(''), sending = ref(false)
const answer = ref(''), manualIds = ref([]), expanded = ref(false), editing = ref(false), editedText = ref(''), factEdits = ref({}), copyHint = ref('')
const retrying = ref(false)
const detailElement = ref(null)
let timer, disposed = false, starting = false, lastStart = 0
const analyzing = computed(() => ['draft', 'parsing', 'matching'].includes(session.value.state))
const failed = computed(() => ['parsing_failed', 'matching_failed'].includes(session.value.state))
const FAILED_STAGE_LABELS = { parsing: '岗位与简历读取', retrieving: '相关经历查找', judging: '证据关系判断', supplementary_search: '补充查证' }
const ERROR_CODE_HINTS = {
  AI_SCHEMA_INVALID: '模型输出格式不完整',
  AI_RESPONSE_TRUNCATED: '模型输出被截断',
  AI_RESPONSE_INVALID_JSON: '模型返回内容无法解析',
  AI_RESPONSE_EMPTY: '模型本次没有返回内容',
  EMBEDDING_UNAVAILABLE: '向量服务暂不可用',
  AGENT_ANALYSIS_CLAIM_LOST: '分析执行被中断',
  INPUT_PARSE_FAILED: '岗位或简历文本无法定位',
}
const failedStageLabel = computed(() => FAILED_STAGE_LABELS[session.value.analysisProgress?.stage] || '材料分析')
const analysisErrorText = computed(() => {
  const error = session.value.analysisError
  if (!error) return '分析未完成，已完成步骤会保留。'
  const hint = ERROR_CODE_HINTS[error.code]
  return hint ? `${error.message || '分析未完成'}（${error.code}：${hint}）` : (error.message || '分析未完成，已完成步骤会保留。')
})
const finishedCount = computed(() => Array.isArray(session.value.tasks)
  ? session.value.tasks.filter(item => item.evaluationState === 'completed').length
  : null)
const task = computed(() => session.value.tasks.find(t => t.id === selectedId.value) || session.value.tasks[0])
const operationExpired = computed(() => task.value?.operation?.status === 'running' && new Date(task.value.operation.expiresAt) <= new Date())
const busy = computed(() => sending.value || (task.value?.operation?.status === 'running' && !operationExpired.value))
const done = t => ['accepted', 'rejected', 'skipped', 'ready_for_reevaluation', 'completed_with_risk'].includes(t.state)
const completedCount = computed(() => session.value.tasks.filter(done).length)
const allTasksDone = computed(() => Array.isArray(session.value.tasks) && session.value.tasks.length > 0 && session.value.tasks.every(done))
const labels = { direct: '✓ 直接支持', partial: '◐ 部分支持', transferable: '↗ 可迁移支持', pending: '? 待确认', none_or_conflict: '— 无支持或存在冲突' }
const label = relation => labels[relation] || '处理中'
const qualityLabels = { relevant: '提供了相关信息', partial: '提供了部分信息', not_done: '明确没有做过', unknown: '不清楚/记不清', off_topic: '回答不相关', contradictory: '与已有材料冲突' }
const qualityLabel = q => qualityLabels[q] || q
const candidateFactText = refId => {
  const allFacts = [...session.value.documentUnits.map(u => ({ ...u, id: `fact-${u.id}` })), ...localFacts.value]
  const fact = allFacts.find(f => f.id === refId)
  return fact ? (fact.action || fact.sourceText?.slice(0, 60)) : refId
}
const requirement = t => session.value.requirements.find(r => r.id === t.requirementId) || {}
const localFacts = computed(() => task.value?.localFacts?.filter(f => !f.replaced) || [])
const units = computed(() => [...session.value.documentUnits, ...localFacts.value.map(f => ({ ...f, projectName: '本任务补充', id: f.id }))])
const previews = t => (t.displayUnitIds || []).slice(0, 3).map(id => session.value.documentUnits.find(u => u.id === id) || (t.localFacts?.find(f => f.id === id) && { ...t.localFacts.find(f => f.id === id), projectName: '本任务补充' })).filter(Boolean)
const evidence = computed(() => {
  const order = task.value?.displayUnitIds || []
  const rank = id => order.includes(id) ? order.indexOf(id) : 1000
  return (task.value?.judgments || []).filter(j => j.relation !== 'none_or_conflict' || j.reasonCode === 'explicit_conflict').map(j => ({ judgment: j, unit: units.value.find(u => u.id === j.unitId) })).filter(i => i.unit).sort((a, b) => rank(a.unit.id) - rank(b.unit.id))
})
const visibleEvidence = computed(() => expanded.value ? evidence.value : evidence.value.slice(0, 3))
const target = computed(() => session.value.documentUnits.find(u => u.id === task.value?.selectedTargetUnitId))
const recommended = computed(() => previews(task.value || {})[0])
const aspectText = ids => (ids || []).map(id => requirement(task.value).aspects?.find(a => a.id === id)?.text).filter(Boolean).join('；')
const taskIndex = computed(() => session.value.tasks.findIndex(t => t.id === task.value?.id))
const supportedAspects = computed(() => {
  const aspects = requirement(task.value || {}).aspects || []
  const relations = task.value?.overallJudgment?.aspectRelations
  if (Array.isArray(relations) && relations.length) {
    const ok = new Set(relations.filter(r => ['direct', 'partial', 'transferable'].includes(r.relation)).map(r => r.aspectId))
    return aspects.filter(a => ok.has(a.id))
  }
  const missing = new Set(task.value?.overallJudgment?.missingAspectIds || [])
  return aspects.filter(a => !missing.has(a.id))
})
const unsupportedAspects = computed(() => (requirement(task.value || {}).aspects || []).filter(a => !supportedAspects.value.some(s => s.id === a.id)))
const evidenceOverrides = ref({})
const evidenceOpen = item => evidenceOverrides.value[item.unit.id] ?? (evidence.value[0]?.unit.id === item.unit.id)
function toggleEvidence(item) { evidenceOverrides.value[item.unit.id] = !evidenceOpen(item) }
const secondRoundText = computed(() => {
  const round = task.value?.retrieval?.round2
  if (round?.status === 'completed') return `补查已评估 ${round.candidateUnitIds.length} 条，召回已结束`
  return round?.reason === 'all_units_examined' ? '已检查全部原文，无需补查' : '已有相关证据或线索，不补查'
})
const canGenerate = computed(() => target.value && (task.value.generationAttempts || 0) < 3 && task.value.judgments.some(j => ['direct', 'partial', 'transferable'].includes(j.relation) && units.value.some(u => u.id === j.unitId && u.projectId === target.value.projectId)))
const adoptable = computed(() => ['passed', 'warning'].includes(task.value?.candidate?.verification?.status))
const candidateFacts = computed(() => {
  const refs = task.value?.candidate?.factRefs || []
  return [...session.value.documentUnits.map(u => ({ ...u, id: `fact-${u.id}` })), ...localFacts.value].filter(f => refs.includes(f.id))
})
const stages = computed(() => [
  { key: 'parsing', text: '读取岗位与简历' }, { key: 'retrieving', text: '查找相关经历' }, { key: 'judging', text: '判断证据关系' },
  ...(session.value.tasks.some(t => t.retrieval?.round2?.candidateUnitIds?.length) ? [{ key: 'supplementary_search', text: '补查未找到证据的要求' }] : []),
])
function selectTask(taskId) {
  selectedId.value = taskId; expanded.value = false; editing.value = false; answer.value = ''; manualIds.value = []; error.value = ''; copyHint.value = ''; evidenceOverrides.value = {}
  if (window.matchMedia('(max-width: 899px)').matches) nextTick(() => detailElement.value?.scrollIntoView({ block: 'start' }))
}
async function refresh() {
  try {
    const result = await agentSessionApi.get(id)
    if (disposed) return
    session.value = result; error.value = ''
    if (!analyzing.value && !failed.value) clearAgentRecovery(id)
    if (result.state === 'draft' || (['parsing', 'matching'].includes(result.state) && (!result.analysisClaimExpiresAt || new Date(result.analysisClaimExpiresAt) < new Date()))) await start()
  } catch (e) { if (!disposed) error.value = e.message }
}
async function start() {
  if (starting || Date.now() - lastStart < 1500) return
  starting = true; retrying.value = true; lastStart = Date.now()
  try { await agentSessionApi.start(id); if (!disposed) await refresh() } catch (e) { error.value = e.message } finally { starting = false; retrying.value = false }
}
async function poll() {
  await refresh()
  const shouldContinue = !disposed && !allTasksDone.value && (analyzing.value || failed.value || session.value.tasks.some(t => t.operation?.status === 'running'))
  if (shouldContinue) timer = setTimeout(poll, analyzing.value || session.value.tasks.some(t => t.operation?.status === 'running') ? 2000 : 5000)
}
async function command(action, data = {}) {
  if (busy.value) return
  sending.value = true; error.value = ''
  try {
    await agentSessionApi.workbenchCommand(id, task.value.id, action, data); await refresh()
    if (!disposed && !allTasksDone.value) { clearTimeout(timer); timer = setTimeout(poll, 1000) }
  } catch (e) { error.value = e.message } finally { sending.value = false }
}
async function submitAnswer() { await command('answers', { answer: answer.value, manual: task.value.supplementationPaused }); if (!error.value) answer.value = '' }
async function editFact(fact) { sending.value = true; try { await agentSessionApi.editLocalFact(id, task.value.id, fact.id, factEdits.value[fact.id] ?? fact.sourceText); await refresh() } catch (e) { error.value = e.message } finally { sending.value = false } }
function decide(type) { return command('decision', { type, candidateId: task.value.candidate?.id }) }
function beginEdit() { editedText.value = task.value.candidate.text; editing.value = true }
async function checkEdit() { await command('validate', { text: editedText.value }); if (!error.value) editing.value = false }
async function copy(text) { copyHint.value = await copyText(text) ? '已复制' : '复制未成功，请选中上面的文本手动复制。' }
onMounted(poll)
onBeforeUnmount(() => { disposed = true; clearTimeout(timer) })
</script>

<style scoped>
.workbench-content{width:100%;max-width:var(--workspace-max,1380px);margin:0 auto;padding:20px;box-sizing:border-box}
.toolbar{display:flex;align-items:center;justify-content:flex-end;gap:10px;flex-wrap:wrap}
.toolbar p{margin:0;font-size:13px;color:var(--text-secondary,#6b7280)}
.toolbar a{color:#1769b5;font-size:13px;font-weight:600;text-decoration:none;white-space:nowrap}
.main-layout{width:100%;max-width:1040px;margin:0 auto}
.conclusion-strip{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:14px 20px;margin-bottom:18px;background:var(--surface-content,#fff);border:1px solid var(--border-subtle,#e5e7eb);border-radius:14px}
.strip-label{font-weight:700}
.strip-reason{margin:0;flex:1;min-width:220px;line-height:1.7}
.workspace{display:grid;grid-template-columns:minmax(230px,280px) minmax(0,1fr) minmax(315px,355px);grid-template-areas:"req basis actions";gap:20px;align-items:start}
.requirements{grid-area:req;display:grid;gap:10px;align-content:start;position:sticky;top:5.5rem;max-height:calc(100vh - 6.5rem);overflow-y:auto;padding:2px}
.column-title{font-size:15px;margin:0 0 4px}
.requirement-card{display:grid;grid-template-columns:auto minmax(0,1fr);gap:6px 10px;align-items:start;text-align:left;width:100%;padding:12px 14px;background:var(--surface-content,#fff);border:1px solid var(--border-subtle,#ddd);border-radius:12px;color:inherit;cursor:pointer;min-width:0}
.requirement-card.selected{border-color:var(--color-primary,#1989fa);box-shadow:0 0 0 1px var(--color-primary,#1989fa);background:var(--surface-subtle,#f7f8fa)}
.req-index{font-size:12px;font-weight:700;color:var(--text-secondary,#777);padding-top:2px}
.req-title{font-size:13px;line-height:1.6;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.requirement-card .relation,.req-done{grid-column:2}
.scroll-hint{margin:4px 0 0;text-align:center}
.detail-middle{grid-area:basis;display:grid;gap:16px;min-width:0}
.detail-actions{grid-area:actions;display:grid;gap:16px;min-width:0;position:sticky;top:5.5rem;max-height:calc(100vh - 6.5rem);overflow-y:auto;padding:2px}
.panel{padding:24px;background:var(--surface-content,#fff);border:1px solid var(--border-subtle,#e5e7eb);border-radius:18px;min-width:0}
.panel h2{font-size:20px;line-height:1.55;margin:0 0 14px}
.panel h3{font-size:16px;margin:0 0 14px}
.panel p{line-height:1.7}
.basis-card{padding:14px 16px;border:1px solid var(--border-subtle,#e5e7eb);border-radius:12px;background:var(--surface-subtle,#f7f8fa);margin-bottom:12px}
.basis-card .eyebrow{margin:0 0 6px}
.basis-card h2{font-size:16px;margin:0}
.aspect-row{display:flex;gap:8px;align-items:flex-start;line-height:1.7;margin:8px 0;overflow-wrap:anywhere}
.aspect-label{flex-shrink:0;font-size:12px;line-height:1.5;padding:4px 9px;border-radius:6px;background:#f1f2f5;color:#596273}
.relation{display:inline-flex;justify-self:start;align-items:center;font-size:12px;line-height:1.5;padding:4px 9px;border-radius:6px;background:#f1f2f5;color:#596273}
.relation[data-relation=direct]{background:#e8f7ec;color:#237c43}
.relation[data-relation=partial]{background:#fff4de;color:#8a5e08}
.relation[data-relation=transferable]{background:#edf0ff;color:#5555aa}
.relation[data-relation=pending]{background:#eaf4ff;color:#286da0}
.muted{color:var(--text-secondary,#6b7280);font-size:13px}
.eyebrow{font-size:12px;color:var(--text-secondary,#777);margin:0 0 8px}
.evidence{border:1px solid var(--border-subtle,#e5e7eb);border-radius:12px;margin-bottom:10px;overflow:hidden}
.evidence-toggle{display:flex;align-items:center;gap:8px;width:100%;min-height:44px;padding:10px 14px;border:0;border-radius:0;background:var(--surface-content,#fff);text-align:left}
.evidence-toggle strong{flex:1;min-width:0;font-size:14px;line-height:1.6;overflow-wrap:anywhere}
.evidence-time{flex-shrink:0}
.evidence-toggle .relation{flex-shrink:0}
.caret{font-size:10px;color:var(--text-secondary,#777)}
.evidence-body{padding:0 14px 14px;border-top:1px solid var(--border-subtle,#e5e7eb)}
.evidence-label{font-size:13px;font-weight:600;margin:10px 0 4px}
.evidence-links{display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-top:8px}
.linklike{min-height:0;padding:0;border:0;background:none;color:#1769b5;font-size:13px;text-decoration:underline;cursor:pointer}
.evidence-links summary{color:#1769b5}
.analysis-log{margin:0;padding-left:20px;line-height:1.8}
blockquote{white-space:pre-wrap;margin:12px 0;padding:12px 16px;background:var(--surface-subtle,#f7f8fa);border-left:3px solid #c4cddd;font-size:14px;line-height:1.8;overflow-wrap:anywhere}
button,select,textarea{font:inherit}
button:not(.requirement-card):not(.evidence-toggle):not(.linklike){min-height:40px;padding:9px 14px;border:1px solid var(--border-subtle,#ddd);border-radius:9px;background:var(--surface-content,#fff);color:inherit;cursor:pointer}
button.primary{background:#1769b5;color:white;border-color:#1769b5}
button:disabled{opacity:.45;cursor:default}
button:focus-visible,summary:focus-visible{outline:2px solid #1769b5;outline-offset:3px}
textarea,select{width:100%;box-sizing:border-box;border:1px solid var(--border-subtle,#ccd1d8);border-radius:9px;padding:12px;background:var(--surface-content,#fff);color:inherit;font-size:14px;line-height:1.6;min-width:0}
textarea{resize:vertical}
select{margin:8px 0;white-space:normal}
label{font-size:13px}
.actions{display:flex;align-items:center;justify-content:flex-start;gap:10px;flex-wrap:wrap;margin-top:12px}
.manual-selection,.local-fact{margin-top:18px}
summary{cursor:pointer;font-size:13px;line-height:1.7}
.check-row{display:flex;gap:9px;align-items:flex-start;padding:10px 0;line-height:1.6}
.check-row input{flex-shrink:0;margin-top:5px}
.error-banner{padding:12px;background:#fff3e6;color:#8a4d09;border-radius:10px}
.stages{padding-left:22px;color:#777;line-height:2}
.stages .current{color:#1769b5;font-weight:600}
.selected-expression{margin-top:20px;padding:16px;background:#eef8f1;border-radius:12px}
.copyable{user-select:text;white-space:pre-wrap;overflow-wrap:anywhere}
.editor{margin-top:16px}
.candidate{font-size:16px}
.question-context{padding:12px 16px;background:#f0f7ff;border-radius:10px;margin-bottom:12px;border-left:3px solid #1989fa}.question-context p{margin:4px 0}
.local-facts-list{margin-top:16px;padding-top:12px;border-top:1px solid var(--border-subtle,#eee)}.local-fact{padding:12px;background:var(--surface-subtle,#f9fafb);border-radius:8px;margin-bottom:8px}.local-fact p{margin:6px 0}.local-fact textarea{margin:8px 0}
.answer-history{margin-top:16px}.history-item{padding:10px 0;border-bottom:1px solid var(--border-subtle,#eee)}.history-item:last-child{border-bottom:0}
.candidate-card{padding:16px;border-radius:12px;margin:12px 0;border:1px solid var(--border-subtle,#e5e7eb)}.candidate-card.verification-passed{border-color:#237c43;background:#f8fdf9}.candidate-card.verification-warning{border-color:#8a5e08;background:#fffbf5}.candidate-card.verification-blocked{border-color:#c53030;background:#fff8f8}.candidate-card.verification-unavailable{border-color:#6b7280;background:#f9fafb}
.verification-status{display:flex;align-items:center;gap:8px;margin:8px 0}.status-badge{display:inline-flex;padding:4px 10px;border-radius:6px;font-size:12px;font-weight:500}.status-badge[data-status=passed]{background:#e8f7ec;color:#237c43}.status-badge[data-status=warning]{background:#fff4de;color:#8a5e08}.status-badge[data-status=blocked]{background:#fee;color:#c53030}.status-badge[data-status=unavailable]{background:#f1f2f5;color:#596273}
.findings-list,.limitations-list{margin:8px 0;padding-left:20px;font-size:13px}.findings-list li{color:#c53030;margin:4px 0}.limitations-list li{color:var(--text-secondary,#6b7280);margin:4px 0}
.claim-item{padding:8px 0;border-bottom:1px solid var(--border-subtle,#eee)}.claim-item:last-child{border-bottom:0}
.warning-text{color:#c53030;font-weight:500}
@media(max-width:1199px){.workspace{grid-template-columns:minmax(0,1fr) minmax(295px,355px);grid-template-areas:"req req" "basis actions"}.requirements{position:static;max-height:none;overflow:visible;grid-template-columns:repeat(auto-fit,minmax(220px,1fr))}.column-title{grid-column:1/-1}.scroll-hint{display:none}.detail-actions{position:static;max-height:none;overflow:visible}}
@media(max-width:899px){.workspace{grid-template-columns:1fr;grid-template-areas:"req" "basis" "actions"}.workbench-content{padding:12px}.requirements{grid-template-columns:repeat(auto-fit,minmax(250px,1fr))}.panel{padding:18px}.detail-middle{scroll-margin-top:20px}.toolbar p{display:none}.strip-reason{min-width:100%}}
@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto}}
</style>
