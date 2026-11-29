<script setup>
import { computed } from 'vue'

const props = defineProps({
  progress: { type: Object, default: () => ({}) },
  stages: { type: Array, required: true },
  state: { type: String, required: true },
})
const activeStage = computed(() => props.progress.stage || (['draft', 'parsing'].includes(props.state) ? 'parsing' : ''))
const activeIndex = computed(() => props.stages.findIndex(stage => stage.key === activeStage.value))
const message = computed(() => props.progress.message || (activeStage.value === 'parsing' ? '正在读取岗位与简历' : '正在分析你的材料'))
const stageState = index => index === activeIndex.value ? 'current' : index < activeIndex.value ? props.stages[index].complete === false ? 'pending' : 'complete' : 'waiting'
const statusText = index => stageState(index) === 'waiting' && props.stages[index].waitingText
  ? props.stages[index].waitingText
  : ({ current: '进行中', complete: '已完成', pending: '待继续', waiting: '等待开始' })[stageState(index)]
</script>

<template>
  <section class="analysis-progress" aria-labelledby="analysis-heading">
    <div class="analysis-copy" aria-live="polite" aria-atomic="true">
      <p class="analysis-eyebrow">正在分析你的材料</p>
      <h2 id="analysis-heading">{{ message }}</h2>
      <ol class="analysis-stages" aria-label="分析进度">
        <li v-for="(stage, index) in stages" :key="stage.key" :class="stageState(index)" :aria-current="index === activeIndex ? 'step' : undefined">
          <span class="stage-marker" aria-hidden="true">{{ stageState(index) === 'complete' ? '✓' : '' }}</span>
          <span class="stage-title">{{ stage.text }}</span>
          <span class="stage-status">{{ statusText(index) }}</span>
        </li>
      </ol>
      <p v-if="progress.batchCount" class="analysis-batch">本项已处理 {{ progress.batch }} / {{ progress.batchCount }} 批经历</p>
      <p class="analysis-note">完成全部分析后即可操作。<br />离开页面后，分析会继续运行。</p>
    </div>
    <div class="analysis-art" aria-hidden="true">
      <div class="analysis-art__grid"></div>
      <div class="analysis-art__paper"></div>
      <div class="analysis-art__circles"><i></i><i></i></div>
      <div class="analysis-art__stripes"><i></i><i></i></div>
      <img class="analysis-art__person" :src="'/images/analysis-thinking-man.png'" alt="" width="1024" height="1024" decoding="async" />
      <div class="analysis-document analysis-document--job">
        <svg viewBox="0 0 40 40" fill="none"><rect x="5" y="13" width="30" height="23" rx="3"/><path d="M14 13V7h12v6M5 23c10 5 20 5 30 0M17 23h6v7h-6z"/></svg>
        <strong>岗位 JD</strong><span></span><span></span><span></span>
      </div>
      <div class="analysis-document analysis-document--resume">
        <svg viewBox="0 0 40 40" fill="none"><circle cx="20" cy="11" r="7"/><path d="M6 37v-5c0-7 6-11 14-11s14 4 14 11v5z"/></svg>
        <strong>简历原文</strong><span></span><span></span><span></span>
      </div>
    </div>
  </section>
</template>

<style scoped src="../../styles/analysis-progress.css"></style>
