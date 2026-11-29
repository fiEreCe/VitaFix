<template>
  <div class="forest-theme workbench-theme">
    <h1>工作台样式热更新回归</h1>
    <div class="workspace">
      <nav class="requirements">
        <h3 class="column-title">岗位要求</h3>
        <div class="requirement-list">
          <button class="requirement-card selected"><span class="req-index">01</span><strong class="req-title">完整显示岗位要求并保持卡片样式</strong><span class="relation" data-relation="pending">待确认</span></button>
        </div>
      </nav>
      <section class="detail-middle"><section class="panel"><h3>岗位依据</h3></section></section>
      <aside class="detail-actions"><h3>当前要求的表达</h3></aside>
    </div>
  </div>
</template>

<style scoped>
.workspace { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 20px; }
.requirement-card { display: block; padding: 20px; }
</style>
