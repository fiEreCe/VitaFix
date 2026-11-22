<template>
  <AppPage title="输入简历" description="选择粘贴文本或上传原始文件" back @back="$router.back()">
    <div class="content reading-column">
      <!-- 输入方式切换 -->
      <div class="method-tabs" role="tablist" aria-label="输入方式">
        <button
          id="resume-method-tab-0"
          type="button"
          role="tab"
          :class="['method-tab', 'pressable', { active: method === 'paste' }]"
          :aria-selected="method === 'paste'"
          aria-controls="resume-method-panel-0"
          :tabindex="method === 'paste' ? 0 : -1"
          @click="method = 'paste'"
          @keydown="handleMethodKeydown"
        >
          <van-icon name="edit" aria-hidden="true" /> 粘贴文本
        </button>
        <button
          id="resume-method-tab-1"
          type="button"
          role="tab"
          :class="['method-tab', 'pressable', { active: method === 'upload' }]"
          :aria-selected="method === 'upload'"
          aria-controls="resume-method-panel-1"
          :tabindex="method === 'upload' ? 0 : -1"
          @click="method = 'upload'"
          @keydown="handleMethodKeydown"
        >
          <van-icon name="uploader" aria-hidden="true" /> 上传文件
        </button>
      </div>

      <!-- ============= 方式一：粘贴文本 ============= -->
      <div
        v-if="method === 'paste'"
        id="resume-method-panel-0"
        role="tabpanel"
        aria-labelledby="resume-method-tab-0"
      >
        <div class="tip-card">
          <van-icon name="info-o" />
          <span>从简历文件（PDF/Word）中复制全文，粘贴到下方。AI会自动识别各个板块。</span>
        </div>

        <van-field
          v-model="resumeText"
          type="textarea"
          placeholder="请粘贴你的简历全文..."
          rows="10"
          show-word-limit
          maxlength="20000"
          autosize
        />
      </div>

      <!-- ============= 方式二：上传文件 ============= -->
      <div
        v-else
        id="resume-method-panel-1"
        class="upload-method"
        role="tabpanel"
        aria-labelledby="resume-method-tab-1"
      >
        <div class="tip-card">
          <van-icon name="info-o" />
          <span>支持 PDF、DOCX、TXT 格式，文件最大 20MB</span>
        </div>

        <!-- 拖拽上传区 -->
        <label
          for="resume-file"
          class="drop-zone"
          :class="{ dragover: isDragover, 'has-file': uploadedFile, 'is-uploading': processing }"
          :aria-busy="processing"
          @dragover.prevent="isDragover = true"
          @dragleave.prevent="isDragover = false"
          @drop.prevent="handleDrop"
        >
          <input
            id="resume-file"
            class="file-input"
            type="file"
            accept=".pdf,.docx,.txt"
            aria-label="上传简历文件"
            :aria-busy="processing"
            :disabled="processing"
            @change="handleFileSelect"
          />

          <template v-if="processing">
            <van-loading size="32" />
            <p class="drop-text">正在提取并识别简历内容，请稍候</p>
          </template>

          <template v-else-if="uploadedFile">
            <van-icon name="document" size="40" color="#1989fa" />
            <p class="drop-text">{{ uploadedFile.name }}</p>
            <p class="drop-hint">
              {{ formatFileSize(uploadedFile.size) }} · 点击重新选择
            </p>
          </template>

          <template v-else>
            <van-icon name="plus" size="40" color="#c8c9cc" />
            <p class="drop-text">点击上传文件，或将文件拖拽到此处</p>
            <p class="drop-hint">支持 PDF / DOCX / TXT</p>
          </template>
        </label>
      </div>

      <!-- ============= 排版乱序警告 ============= -->
      <div v-if="layoutWarning" class="layout-warning" role="alert">
        <van-icon name="warning-o" aria-hidden="true" />
        <div class="layout-warning-body">
          <p class="layout-warning-title">
            {{ layoutWarning.forced ? '识别结果可能不准确' : 'PDF 排版顺序可能错乱' }}
          </p>
          <p class="layout-warning-text">{{ layoutWarning.message }}</p>
          <div v-if="!layoutWarning.forced" class="layout-warning-actions">
            <button
              type="button"
              class="layout-action pressable"
              data-test="paste-action"
              @click="switchToPaste"
            >
              粘贴文本
            </button>
            <button
              type="button"
              class="layout-action pressable"
              data-test="choose-file"
              @click="chooseAnotherFile"
            >
              重新选择文件（推荐 DOCX）
            </button>
            <button
              type="button"
              class="layout-action layout-action-primary pressable"
              data-test="force-upload"
              @click="forceUpload"
            >
              仍然尝试识别
            </button>
          </div>
          <label v-else class="layout-confirm">
            <input v-model="layoutRiskAccepted" type="checkbox" />
            <span>我已核对识别结果，仍要继续</span>
          </label>
        </div>
      </div>

      <!-- ============= 解析结果展示 ============= -->
      <div v-if="parsedResult" class="parsed-section">
        <details class="block-card">
          <summary>查看与纠正提取原文（可选）</summary>
          <p>修改后请重新识别，再开始分析。</p>
          <van-field v-model="resumeText" type="textarea" rows="8" autosize maxlength="50000" aria-label="纠正简历原文" />
          <van-button :disabled="processing" @click="submitResume">保存纠正并重新识别</van-button>
        </details>
        <div class="section-header">
          <span class="section-title">AI 识别结果</span>
          <span class="section-hint">请检查识别是否准确</span>
        </div>

        <div v-if="parsedResult.summary" class="block-card">
          <div class="block-header">📝 个人评价</div>
          <p class="item-desc summary-text">{{ parsedResult.summary }}</p>
        </div>

        <div v-if="parsedResult.education?.length" class="block-card">
          <div class="block-header">🎓 教育背景</div>
          <div v-for="(edu, i) in parsedResult.education" :key="i" class="block-item">
            <div class="item-title">{{ edu.school }} · {{ edu.major }}</div>
            <div class="item-meta">{{ edu.degree }} | {{ edu.period }}</div>
            <div v-if="edu.description" class="item-desc">{{ edu.description }}</div>
          </div>
        </div>

        <div v-if="parsedResult.experience?.length" class="block-card">
          <div class="block-header">💼 工作与实习经历</div>
          <div v-for="(exp, i) in parsedResult.experience" :key="i" class="block-item">
            <div class="item-title">{{ exp.company }} · {{ exp.position }}</div>
            <div class="item-meta">{{ exp.period }}</div>
            <template v-if="exp.bullets?.length">
              <ul class="bullet-list">
                <li v-for="bullet in exp.bullets" :key="bullet.id">{{ bullet.text }}</li>
              </ul>
            </template>
            <div v-else-if="exp.description" class="item-desc">{{ exp.description }}</div>
          </div>
        </div>

        <div v-if="parsedResult.projects?.length" class="block-card">
          <div class="block-header">📊 项目经历</div>
          <div v-for="(proj, i) in parsedResult.projects" :key="i" class="block-item">
            <div class="item-title">{{ proj.name }}</div>
            <div class="item-meta">{{ proj.role }} | {{ proj.period }}</div>
            <template v-if="proj.bullets?.length">
              <ul class="bullet-list">
                <li v-for="bullet in proj.bullets" :key="bullet.id">{{ bullet.text }}</li>
              </ul>
            </template>
            <div v-else-if="proj.description" class="item-desc">{{ proj.description }}</div>
          </div>
        </div>

        <div v-if="parsedResult.skills?.length" class="block-card">
          <div class="block-header">🛠 技能</div>
          <div class="tag-list">
            <van-tag v-for="s in parsedResult.skills" :key="s" color="#1989fa" plain>{{ s }}</van-tag>
          </div>
        </div>

        <div v-if="parsedResult.certifications?.length" class="block-card">
          <div class="block-header">🏅 证书与语言</div>
          <div class="tag-list">
            <van-tag
              v-for="cert in parsedResult.certifications"
              :key="cert"
              color="#07c160"
              plain
            >{{ cert }}</van-tag>
          </div>
        </div>

        <div v-if="parsedResult.otherSections?.length" class="block-card">
          <div class="block-header">📌 其他内容</div>
          <div v-for="(section, i) in parsedResult.otherSections" :key="i" class="block-item">
            <div class="item-title">{{ section.title }}</div>
            <div class="item-desc">{{ section.content }}</div>
          </div>
        </div>

        <div v-if="!hasAnalyzableExperience" class="empty-hint">
          未识别到可分析的工作或项目经历，请补充经历或调整文本后重试。
        </div>
      </div>

      <!-- ============= 操作按钮 ============= -->
      <div class="actions">
        <van-button
          type="primary"
          block
          round
          :loading="processing"
          :disabled="processing || (!resumeText.trim() && !uploadedFile) || (method === 'upload' && layoutWarning && !layoutWarning.forced)"
          @click="handlePrimary"
        >
          {{ parsedResult ? '重新识别' : 'AI识别简历' }}
        </van-button>

        <div v-if="currentResumeId" class="action-row">
          <van-button
            plain
            block
            round
            type="success"
            :disabled="processing || !canProceed()"
            @click="goSupplement"
          >
            确认，补充额外经历
          </van-button>
          <van-button
            v-if="hasAnalyzableExperience"
            plain
            block
            round
            style="margin-top:8px"
            :disabled="processing || !canProceed()"
            @click="startAnalysis"
          >
            跳过补充，直接分析
          </van-button>
        </div>
      </div>
    </div>
  </AppPage>
</template>

<script setup>
import { ref, computed, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'vant'
import { resumeApi } from '../api'
import AppPage from '../components/ui/AppPage.vue'

const route = useRoute()
const router = useRouter()

const method = ref('paste')
const resumeText = ref('')
const submitting = ref(false)
const parsedResult = ref(null)
const currentResumeId = ref('')
const identifiedText = ref('')

// 文件上传状态
const uploadedFile = ref(null)
const isDragover = ref(false)
const uploading = ref(false)
const layoutWarning = ref(null)
const layoutRiskAccepted = ref(false)

const inputMethods = ['paste', 'upload']

// 上传与文本重新识别共用同一互斥状态，处理期间禁止再次上传/重新识别/进入下一步。
const processing = computed(() => uploading.value || submitting.value)

const hasAnalyzableExperience = computed(() => {
  const parsed = parsedResult.value
  if (!parsed) return true
  const entries = [...(parsed.projects || []), ...(parsed.experience || [])]
  return entries.some((item) => (
    (Array.isArray(item?.bullets) && item.bullets.some((bullet) => bullet?.text?.trim()))
    || (typeof item?.description === 'string' && item.description.trim())
  ))
})

function handleMethodKeydown(event) {
  const currentIndex = inputMethods.indexOf(method.value)
  let nextIndex

  if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % inputMethods.length
  else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + inputMethods.length) % inputMethods.length
  else if (event.key === 'Home') nextIndex = 0
  else if (event.key === 'End') nextIndex = inputMethods.length - 1
  else return

  event.preventDefault()
  method.value = inputMethods[nextIndex]
  document.getElementById(`resume-method-tab-${nextIndex}`)?.focus()
}

const jdId = computed(() => route.query.jdId || '')

/** 拖拽上传 */
function handleDrop(e) {
  isDragover.value = false
  if (processing.value) return
  const file = e.dataTransfer.files[0]
  if (file) uploadFile(file)
}

/** 点击选择文件 */
function handleFileSelect(e) {
  const file = e.target.files[0]
  // 允许再次选择同一个文件
  e.target.value = ''
  if (file && !processing.value) uploadFile(file)
}

/** 新输入开始后，旧结果不能再作为可确认结果使用。 */
function clearStaleResult() {
  parsedResult.value = null
  currentResumeId.value = ''
}

function resetLayoutWarning() {
  layoutWarning.value = null
  layoutRiskAccepted.value = false
}

function canProceed() {
  return resumeText.value === identifiedText.value && (!layoutWarning.value?.forced || layoutRiskAccepted.value)
}

function switchToPaste() {
  method.value = 'paste'
  resetLayoutWarning()
}

async function chooseAnotherFile() {
  method.value = 'upload'
  await nextTick()
  document.getElementById('resume-file')?.click()
}

function forceUpload() {
  if (uploadedFile.value) uploadFile(uploadedFile.value, { force: true })
}

/** 上传并解析文件 */
async function uploadFile(file, { force = false } = {}) {
  if (processing.value) return

  const ext = '.' + file.name.split('.').pop().toLowerCase()
  const allowed = ['.pdf', '.docx', '.txt']
  if (!allowed.includes(ext)) {
    showToast('仅支持 PDF、DOCX、TXT 格式')
    return
  }

  clearStaleResult()
  resetLayoutWarning()
  resumeText.value = ''
  uploading.value = true
  uploadedFile.value = file

  try {
    const res = await resumeApi.upload(file, { force })
    resumeText.value = res.rawText
    identifiedText.value = res.rawText
    parsedResult.value = res.parsed
    currentResumeId.value = res.id
    if (res.layoutWarning) {
      layoutWarning.value = {
        forced: true,
        message: '本次结果是在 PDF 排版顺序可能错乱的情况下识别的，请逐条核对后再继续。',
        signals: res.layoutWarning.signals || [],
      }
      layoutRiskAccepted.value = false
    }
    showToast('识别成功，请核对结果')
  } catch (e) {
    // 失败时保留已选文件与可重试入口，但清除本次失效的 resumeId。
    clearStaleResult()
    if (e.code === 'RESUME_LAYOUT_DISORDERED') {
      layoutWarning.value = {
        forced: false,
        message: e.message,
        signals: e.signals || [],
      }
    } else {
      const requestId = e.requestId ? `（请求ID: ${e.requestId}）` : ''
      console.error('简历上传失败', { code: e.code, requestId: e.requestId })
      showToast('解析失败: ' + e.message + requestId)
    }
  } finally {
    uploading.value = false
  }
}

/** 文本提交 → AI解析（用户主动触发的重新识别） */
async function submitResume() {
  if (processing.value) return
  const text = resumeText.value.trim()
  if (!text) {
    showToast('请先输入或上传简历')
    return
  }

  clearStaleResult()
  resetLayoutWarning()
  submitting.value = true
  try {
    const res = await resumeApi.create(text)
    currentResumeId.value = res.id
    parsedResult.value = res.parsed
    identifiedText.value = res.rawText || text
    resumeText.value = identifiedText.value
    showToast('识别成功，请核对结果')
  } catch (e) {
    const requestId = e.requestId ? `（请求ID: ${e.requestId}）` : ''
    showToast('识别失败: ' + e.message + requestId)
  } finally {
    submitting.value = false
  }
}

/** 主按钮：已有文件但文本尚未就绪时重试上传，否则走文本重新识别。 */
function handlePrimary() {
  if (processing.value) return
  if (method.value === 'upload' && uploadedFile.value && !resumeText.value.trim()) {
    uploadFile(uploadedFile.value)
    return
  }
  submitResume()
}

function goSupplement() {
  if (!canProceed()) return
  // 持久化到 localStorage，防止刷新丢失
  savePendingState()
  router.push({
    path: '/supplement',
    query: { resumeId: currentResumeId.value, jdId: jdId.value },
  })
}

function startAnalysis() {
  if (!canProceed()) return
  savePendingState()
  router.push({
    path: '/supplement',
    query: { resumeId: currentResumeId.value, jdId: jdId.value, skip: '1' },
  })
}

function savePendingState() {
  localStorage.setItem('pendingResumeId', currentResumeId.value)
  localStorage.setItem('pendingJdId', jdId.value)
}

function formatFileSize(bytes) {
  if (bytes < 1024) return bytes + 'B'
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + 'KB'
  return (bytes / 1048576).toFixed(1) + 'MB'
}
</script>

<style scoped>
/* ============ 基础布局 ============ */
.content {
  min-width: 0;
}

/* ============ 方式切换标签 ============ */
.method-tabs {
  display: flex;
  gap: 10px;
  margin-bottom: 16px;
}

.method-tab {
  flex: 1;
  text-align: center;
  min-height: 2.75rem;
  padding: 0.625rem;
  background: var(--bg-card);
  border-radius: var(--radius-md);
  font-size: 14px;
  color: var(--text-secondary);
  cursor: pointer;
  border: 1px solid transparent;
  transition: color 0.2s, border-color 0.2s, background-color 0.2s;
}

.method-tab.active {
  color: var(--color-primary);
  border-color: var(--color-primary);
  background: #f0f8ff;
}

/* ============ 提示卡片 ============ */
.tip-card {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  background: #f0f8ff;
  border-radius: var(--radius-md);
  padding: 12px;
  font-size: 13px;
  color: var(--color-primary);
  line-height: 1.5;
  margin-bottom: 16px;
}

.tip-card .van-icon {
  font-size: 18px;
  flex-shrink: 0;
  margin-top: 1px;
}

/* ============ 拖拽上传区 ============ */
.drop-zone {
  display: block;
  position: relative;
  border: 2px dashed #ddd;
  border-radius: var(--radius-lg);
  padding: 48px 24px;
  text-align: center;
  cursor: pointer;
  transition: border-color 0.2s, background-color 0.2s;
  background: var(--bg-card);
}

.file-input {
  position: absolute;
  z-index: 1;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: pointer;
}

.drop-zone:focus-within {
  border-color: var(--color-primary);
  box-shadow: var(--focus-ring);
}

.drop-zone.is-uploading {
  cursor: progress;
  opacity: 0.72;
}

.file-input:disabled {
  cursor: progress;
}

.drop-zone:hover {
  border-color: var(--color-primary);
  background: #f0f8ff;
}

.drop-zone.dragover {
  border-color: var(--color-primary);
  background: #e6f7ff;
  transform: scale(1.02);
}

.drop-zone.has-file {
  border-style: solid;
  border-color: var(--color-primary);
  background: #f0f8ff;
}

.drop-text {
  margin: 12px 0 4px;
  font-size: 14px;
  color: var(--text-primary);
}

.drop-hint {
  margin: 0;
  font-size: 12px;
  color: var(--text-disabled);
}

/* ============ 解析结果 ============ */
.parsed-section {
  margin-top: 24px;
}

.section-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
}

.section-title {
  font-size: 16px;
  font-weight: 600;
}

.section-hint {
  font-size: 12px;
  color: var(--text-secondary);
}

.block-card {
  background: var(--bg-card);
  border-radius: var(--radius-md);
  padding: 14px;
  margin-bottom: 12px;
}

.block-header {
  font-size: 15px;
  font-weight: 600;
  margin-bottom: 10px;
}

.block-item {
  padding: 8px 0;
  border-bottom: 1px solid #f5f5f5;
}

.block-item:last-child { border-bottom: none; }

.item-title {
  font-size: 14px;
  font-weight: 500;
  margin-bottom: 2px;
}

.item-meta {
  font-size: 12px;
  color: var(--text-secondary);
  margin-bottom: 4px;
}

.item-desc {
  font-size: 13px;
  color: var(--text-secondary);
  line-height: 1.5;
  white-space: pre-wrap;
}

.summary-text {
  margin: 0;
}

.bullet-list {
  margin: 4px 0 0;
  padding-left: 1.2em;
  font-size: 13px;
  color: var(--text-secondary);
  line-height: 1.6;
}

.bullet-list li + li {
  margin-top: 4px;
}

.empty-hint {
  background: #fff7e6;
  border-radius: var(--radius-md);
  padding: 12px;
  font-size: 13px;
  line-height: 1.5;
  color: #d46b08;
}

/* ============ 版面乱序警告 ============ */
.layout-warning {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  background: #fff7e6;
  border: 1px solid #ffd591;
  border-radius: var(--radius-md);
  padding: 12px;
  margin-bottom: 16px;
  font-size: 13px;
  line-height: 1.5;
  color: #ad4e00;
}

.layout-warning .van-icon {
  font-size: 18px;
  flex-shrink: 0;
  margin-top: 1px;
}

.layout-warning-body {
  min-width: 0;
}

.layout-warning-title {
  margin: 0 0 4px;
  font-weight: 600;
}

.layout-warning-text {
  margin: 0 0 10px;
  word-break: break-word;
}

.layout-warning-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.layout-action {
  min-height: 2rem;
  padding: 4px 10px;
  border: 1px solid #ffd591;
  border-radius: 6px;
  background: #fff;
  color: #ad4e00;
  font-size: 12px;
  cursor: pointer;
}

.layout-action-primary {
  border-color: #fa8c16;
  background: #fa8c16;
  color: #fff;
}

.layout-confirm {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  cursor: pointer;
}

.layout-confirm input {
  margin-top: 2px;
}

.tag-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

/* ============ 按钮区 ============ */
.actions {
  margin-top: 20px;
  padding-bottom: 32px;
}

.action-row {
  margin-top: 12px;
}

/* ============ PC 响应式 ============ */
@media (min-width: 56.25rem) {
  .content {
    padding-block: var(--spacing-lg);
  }

  .drop-zone {
    padding: 72px 48px;
  }

  .drop-zone:hover {
    border-color: var(--color-primary);
    background: #f0f8ff;
  }

  .block-card {
    padding: 20px;
  }

  .method-tab {
    font-size: 15px;
    padding: 12px;
  }
}
</style>
