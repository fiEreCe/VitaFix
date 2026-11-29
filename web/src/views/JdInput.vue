<template>
  <AppPage class="forest-theme input-theme jd-theme" title="输入岗位 JD" description="先确认岗位原文，再进入简历匹配" back @back="router.back()">
    <div class="content reading-column">
      <div class="input-accent" aria-hidden="true"></div>
      <!-- 方式选择 -->
      <div class="method-tabs" role="tablist" aria-label="输入方式">
        <button
          id="jd-method-tab-0"
          type="button"
          role="tab"
          :class="['method-tab', 'pressable', { active: method === 'text' }]"
          :aria-selected="method === 'text'"
          aria-controls="jd-method-panel-0"
          :tabindex="method === 'text' ? 0 : -1"
          @click="method = 'text'"
          @keydown="handleMethodKeydown"
        >
          <van-icon name="edit" aria-hidden="true" /> 粘贴文本
        </button>
        <button
          id="jd-method-tab-1"
          type="button"
          role="tab"
          :class="['method-tab', 'pressable', { active: method === 'image' }]"
          :aria-selected="method === 'image'"
          aria-controls="jd-method-panel-1"
          :tabindex="method === 'image' ? 0 : -1"
          @click="method = 'image'"
          @keydown="handleMethodKeydown"
        >
          <van-icon name="photo" aria-hidden="true" /> 截图识别
        </button>
      </div>

      <!-- 文本输入 -->
      <div
        v-if="method === 'text'"
        id="jd-method-panel-0"
        class="text-input-area"
        role="tabpanel"
        aria-labelledby="jd-method-tab-0"
      >
        <label class="input-label" for="jd-original-text">岗位 JD 原文</label>
        <van-field
          id="jd-original-text"
          v-model="jdText"
          type="textarea"
          placeholder="请粘贴岗位JD内容（Ctrl+V）"
          rows="10"
          show-word-limit
          maxlength="10000"
          autosize
        />
      </div>

      <!-- 截图识别 -->
      <div
        v-else
        id="jd-method-panel-1"
        class="image-input-area"
        role="tabpanel"
        aria-labelledby="jd-method-tab-1"
      >
        <van-uploader
          :after-read="handleImageUpload"
          accept="image/*"
          max-count="1"
          :preview-image="true"
          :disabled="ocrLoading"
        >
          <div v-if="!ocrLoading" class="upload-placeholder">
            <van-icon name="photograph" size="40" />
            <p>点击上传JD截图</p>
            <p class="upload-hint">支持 JPG / PNG 格式</p>
          </div>
          <div v-else class="upload-placeholder">
            <van-loading size="24" />
            <p style="margin-top:12px">AI 正在识别图片文字...</p>
          </div>
        </van-uploader>

        <div v-if="ocrText" class="ocr-result">
          <label class="ocr-label" for="jd-ocr-text">AI 识别结果（可编辑修改）：</label>
          <van-field
            id="jd-ocr-text"
            v-model="ocrText"
            type="textarea"
            rows="8"
            autosize
            placeholder="识别结果将显示在这里..."
          />
        </div>
      </div>

      <!-- 底部操作 -->
      <div class="actions">
        <van-button
          class="parse-button"
          aria-describedby="jd-input-hint"
          type="primary"
          block
          :loading="submitting"
          :disabled="!canSubmit"
          @click="submitJD"
        >
          解析JD
        </van-button>
        <p id="jd-input-hint" class="input-hint" role="status" aria-live="polite">{{ inputHint }}</p>
      </div>
    </div>

    <!-- 解析结果预览 -->
    <van-action-sheet class="forest-theme jd-result-sheet" v-model:show="showResult" title="JD解析结果" :closeable="true">
      <div class="parse-result">
        <div class="parse-item">
          <span class="parse-label">公司</span>
          <span class="parse-value">{{ parsedResult.company || '未识别' }}</span>
        </div>
        <div class="parse-item">
          <span class="parse-label">岗位</span>
          <span class="parse-value">{{ parsedResult.position || '未识别' }}</span>
        </div>
        <div class="parse-item">
          <span class="parse-label">学历要求</span>
          <span class="parse-value">{{ parsedResult.education || '未识别' }}</span>
        </div>
        <div class="parse-item">
          <span class="parse-label">经验要求</span>
          <span class="parse-value">{{ parsedResult.experience || '未识别' }}</span>
        </div>

        <div class="parse-section">
          <div class="parse-section-title">技能要求</div>
          <div class="tag-list">
            <van-tag
              v-for="skill in parsedResult.skills"
              :key="skill"
              color="#2c5b48"
              plain
            >
              {{ skill }}
            </van-tag>
            <span v-if="!parsedResult.skills?.length" class="no-data">暂无</span>
          </div>
        </div>

        <div class="parse-section">
          <div class="parse-section-title">关键要求（{{ parsedResult.requirements?.length || 0 }}条）</div>
          <div
            v-for="(req, idx) in parsedResult.requirements"
            :key="idx"
            class="req-item"
          >
            {{ idx + 1 }}. {{ req }}
          </div>
          <span v-if="!parsedResult.requirements?.length" class="no-data">暂无</span>
        </div>

        <div class="actions">
          <van-button type="primary" block @click="goNext">
            确认，填写简历
          </van-button>
          <van-button plain block @click="showResult = false" style="margin-top: 8px">
            返回修改
          </van-button>
        </div>
      </div>
    </van-action-sheet>
  </AppPage>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { showToast } from 'vant'
import { jdApi } from '../api'
import AppPage from '../components/ui/AppPage.vue'

const router = useRouter()
const method = ref('text')
const jdText = ref('')
const ocrText = ref('')
const rawOcrText = ref('')  // 保留原始 OCR，便于排查识别问题
const submitting = ref(false)
const ocrLoading = ref(false)
const showResult = ref(false)
const parsedResult = ref({})
const currentJdId = ref('')
const imagePreview = ref('')

const inputMethods = ['text', 'image']

// 按当前输入方式取文本：图片模式优先 OCR 结果，文本模式优先手输内容
function activeText() {
  const primary = method.value === 'image' ? ocrText.value : jdText.value
  const fallback = method.value === 'image' ? jdText.value : ocrText.value
  return (primary || fallback || '').trim()
}

const canSubmit = computed(() => Boolean(activeText()))
const inputHint = computed(() => {
  if (submitting.value) return '正在解析岗位描述，请稍候'
  if (ocrLoading.value) return '正在识别截图文字，请稍候'
  if (canSubmit.value) return '请确认岗位原文完整后再解析'
  return method.value === 'text'
    ? '填写岗位描述后即可解析'
    : '上传截图并确认识别文字后即可解析'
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
  document.getElementById(`jd-method-tab-${nextIndex}`)?.focus()
}

// 截图上传 → OCR识别（仅提取文字，不自动解析JD）
async function handleImageUpload(file) {
  ocrLoading.value = true
  try {
    const res = await jdApi.ocr(file.file)
    ocrText.value = res.rawText
    rawOcrText.value = res.rawOcrText || res.rawText || ''
    imagePreview.value = file.content
    // 保留图片预览，显示识别出的文字让用户确认/编辑
    // 用户修改完后自行点击"解析JD"按钮
    showToast('文字识别完成，请确认后点击解析JD')
  } catch (e) {
    showToast('识别失败: ' + e.message)
  } finally {
    ocrLoading.value = false
  }
}

// 提交JD
async function submitJD() {
  const text = activeText()
  if (!text) {
    showToast('请输入JD内容')
    return
  }

  submitting.value = true
  try {
    const res = await jdApi.create(text)
    currentJdId.value = res.id
    parsedResult.value = res.parsed
    showResult.value = true
  } catch (e) {
    showToast('解析失败: ' + e.message)
  } finally {
    submitting.value = false
  }
}

// 跳转到简历输入
function goNext() {
  showResult.value = false
  router.push({ path: '/resume-input', query: { jdId: currentJdId.value } })
}
</script>

<style scoped src="../styles/input-page.css"></style>
