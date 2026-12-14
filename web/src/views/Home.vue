<template>
  <AppPage class="forest-theme home-theme" title="精投助手" description="围绕岗位证据，完成一轮可验证的简历分析">
    <div class="home">
      <div class="home-grid">
        <section class="hero" aria-labelledby="home-hero-title">
          <p class="hero-eyebrow">证据驱动的 AI 求职教练</p>
          <h2 id="home-hero-title" class="hero-title"><span>让每次简历修改</span><span>都有依据</span></h2>
          <p class="hero-desc">
            对照招聘要求和简历经历，看清哪些地方已经写清楚，哪些还值得补充。
          </p>
          <div class="hero-actions">
            <button
              type="button"
              class="hero-btn pressable"
              data-entry="analysis"
              @click="startNewAnalysis"
            >
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
                <path d="M9 3.75v10.5M3.75 9h10.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
              </svg>
              开始新分析
            </button>
            <button
              type="button"
              class="demo-btn pressable"
              data-entry="demo"
              @click="router.push('/demo')"
            >
              查看引导演示
            </button>
          </div>
        </section>

        <aside class="proof-rail" aria-label="核心闭环">
          <p class="proof-kicker">核心闭环</p>
          <ol>
            <li><strong>看清岗位要求</strong><span>把招聘描述拆成一条条可核对的要求。</span></li>
            <li><strong>找到相关经历</strong><span>看哪些经历能支持要求，哪里还需要补充细节。</span></li>
            <li><strong>审核改写建议</strong><span>核对事实后，由你决定是否采用。</span></li>
          </ol>
          <section class="flow-example" aria-label="岗位证据流程示例">
            <p class="example-label">示例 · 仅用于说明流程</p>
            <div class="example-chain">
              <article class="example-stage">
                <h3>岗位要求</h3>
                <p>推进从需求到交付的完整过程</p>
              </article>
              <span class="example-arrow" aria-hidden="true">→</span>
              <article class="example-stage">
                <h3>真实经历</h3>
                <p>实习期间，参与用户调研、原型与 PRD 撰写及上线验证</p>
              </article>
              <span class="example-arrow" aria-hidden="true">→</span>
              <article class="example-stage">
                <h3>建议修改</h3>
                <p>参与产品全流程，完成原型与 PRD 撰写，跟进上线验证</p>
              </article>
            </div>
          </section>
        </aside>
        <div class="home-art" aria-hidden="true">
          <div class="art-grid"></div>
          <div class="art-paper"></div>
          <img class="art-person" :src="'/images/home-jobseeker.png'" alt="" width="380" height="420" fetchpriority="high" />
          <div class="art-stripes"><i></i><i></i><i></i></div>
          <div class="art-circles"><i></i><i></i><i></i><i></i></div>
        </div>
      </div>

    <!-- 历史记录 -->
      <section class="section" aria-labelledby="history-title">
      <div class="section-header">
        <h2 id="history-title" class="section-title">历史记录</h2>
        <button v-if="totalCount > 0" type="button" class="section-more" @click="router.push('/history')">
          查看全部 <span aria-hidden="true">→</span>
        </button>
      </div>

      <StatusPanel
        v-if="error"
        kind="error"
        :title="error.code === 'ACCESS_REQUIRED' ? '验证访问码后查看历史记录' : '历史记录加载失败'"
        :message="error.message || '请检查网络后重试。'"
        :action-label="error.code === 'ACCESS_REQUIRED' ? '输入访问码' : '重试'"
        retryable
        @retry="load"
      />

      <div v-else-if="loading" class="empty-state">
        <van-loading size="20">加载中...</van-loading>
      </div>

      <div v-else-if="list.length === 0" class="empty-state">
        <p class="empty-text">还没有分析或优化记录</p>
      </div>

      <div v-else class="history-list">
        <RouterLink
          v-for="item in list"
          :key="entityKey(item)"
          class="history-card"
          :to="item.type === 'agent' ? `/agent/${item.id}` : `/result/${item.id}`"
        >
          <div class="card-left">
            <div class="card-name">
              <span class="type-pill">{{ item.type === 'agent' ? '优化会话' : '匹配分析' }}</span>
              {{ item.type === 'agent' ? (item.title || '简历优化会话') : item.name }}
            </div>
            <div class="card-meta">
              <span v-if="item.company">{{ item.company }}</span>
              <span v-if="item.company && item.position"> · </span>
              <span v-if="item.position">{{ item.position }}</span>
            </div>
            <div class="card-time">{{ formatDate(item.updatedAt || item.createdAt) }}</div>
          </div>
          <div class="card-right">
            <template v-if="item.type === 'agent'">
              <div class="agent-state">{{ sessionStateLabel(item.state) }}</div>
              <div class="agent-progress">{{ taskProgress(item).text }}</div>
            </template>
            <template v-else>
              <div class="score-num">{{ item.score }}</div>
              <div class="score-grade">{{ item.grade }}</div>
            </template>
          </div>
        </RouterLink>
      </div>
      </section>

    <!-- 隐私提示 -->
      <div class="privacy-notice">
      <p>
        🔒 记录自创建起保留 7 天；简历、JD 和补充材料自导入起满 7 天且无记录引用时清理。服务启动及每 24 小时执行清理。
        作为 Demo 项目，开发者可能在调试时看到数据，不会用于其他用途。
        可在历史记录中删除本次记录及独占材料；仍被其他记录引用的共享材料继续保留。
      </p>
      </div>
    </div>
  </AppPage>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { agentSessionApi, historyApi } from '../api'
import { formatDate } from '../utils/format'
import {
  entityKey,
  sessionStateLabel,
  sortByRecent,
  taskProgress,
} from '../utils/agent'
import AppPage from '../components/ui/AppPage.vue'
import StatusPanel from '../components/ui/StatusPanel.vue'

const router = useRouter()
const list = ref([])
const totalCount = ref(0)
const loading = ref(true)
const error = ref(null)

async function load(promptForAccess = true) {
  loading.value = true
  error.value = null
  try {
    const [analysisRes, agentRes] = await Promise.all([
      historyApi.list({ page: 1, pageSize: 5 }, { promptForAccess }),
      agentSessionApi.list({ page: 1, pageSize: 5 }, { promptForAccess }),
    ])
    const analyses = (analysisRes.list || []).map((item) => ({ ...item, type: 'analysis' }))
    const agents = (agentRes.list || []).map((item) => ({ ...item, type: 'agent' }))
    list.value = [...analyses, ...agents].sort(sortByRecent).slice(0, 5)
    totalCount.value = (analysisRes.total ?? analyses.length) + (agentRes.total ?? agents.length)
  } catch (e) {
    if (e.code !== 'ACCESS_REQUIRED') console.error('加载历史记录失败:', e)
    error.value = e
  } finally {
    loading.value = false
  }
}

onMounted(() => load(false))

function startNewAnalysis() {
  router.push('/jd-input')
}
</script>

<style scoped src="../styles/home.css"></style>
