// Explicit real-provider smoke test. Uses synthetic text and an isolated temporary database.
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env'), quiet: true });
process.env.MONGOMS_DOWNLOAD_DIR = path.resolve(__dirname, '../../.worktrees/workbench-e2e/mongodb');
process.env.EVIDENCE_WORKBENCH_V2_ENABLED = 'true';
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const mongoose = require('mongoose');
const fs = require('fs');
const assert = require('node:assert/strict');
const report = { startedAt: new Date().toISOString(), source: 'synthetic_material_real_providers', stages: [] };

async function main() {
  const repl = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  let server;
  try {
    process.env.MONGODB_URI = repl.getUri('workbench_live_smoke');
    await mongoose.connect(process.env.MONGODB_URI);
    const app = require('../app');
    server = await new Promise(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
    const base = `http://127.0.0.1:${server.address().port}/api`;
    async function request(method, url, body) {
      const response = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', 'X-User-Id': 'synthetic-live-smoke' }, body: body ? JSON.stringify(body) : undefined });
      const result = await response.json();
      if (!response.ok) throw Error(`${method} ${url}: ${result.code || result.error || response.status}`);
      return result;
    }
    async function stage(name, fn) {
      const started = Date.now(); const result = await fn();
      report.stages.push({ name, durationMs: Date.now() - started }); console.log(`PASS ${name} ${Date.now() - started}ms`);
      return result;
    }
    async function waitSession(id, isDone) {
      const deadline = Date.now() + 8 * 60 * 1000;
      while (Date.now() < deadline) {
        const value = await request('GET', `/agent-sessions/${id}`);
        if (value.analysisError) throw Error(`analysis: ${value.analysisError.code}`);
        const failed = value.tasks?.find(t => t.operation?.status === 'failed');
        if (failed) throw Error(`task: ${failed.operation.error?.code}`);
        if (isDone(value)) return value;
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
      throw Error('SMOKE_TIMEOUT');
    }
    const jd = await stage('jd_input', () => request('POST', '/jd', { rawText: '开展用户访谈，并整理访谈记录。' }));
    const resume = await stage('resume_input', () => request('POST', '/resume', { rawText: '项目经历\n校园预约系统\n角色：产品实习生\n- 在校园预约系统项目中负责用户访谈，整理访谈记录，归纳预约失败反馈。\n- 根据访谈反馈整理预约流程问题清单。' }));
    const created = await request('POST', '/agent-sessions', { jdId: jd.id, resumeId: resume.id });
    assert.equal(created.schemaVersion, 2);
    await request('POST', `/agent-sessions/${created.id}/start`);
    let session = await stage('embedding_retrieval_judgment', () => waitSession(created.id, s => s.state === 'evidence_ready'));
    const task = session.tasks[0];
    report.relation = task.relation; report.retrieval = task.retrieval;
    const targetId = task.displayUnitIds.find(id => session.documentUnits.some(u => u.id === id));
    assert.ok(targetId, 'Synthetic interview evidence must be found');
    await request('POST', `/agent-sessions/${created.id}/tasks/${task.id}/select`, { targetUnitId: targetId });
    await waitSession(created.id, s => s.tasks[0].operation?.status === 'completed');
    await request('POST', `/agent-sessions/${created.id}/tasks/${task.id}/generate`, {});
    session = await stage('generation_and_independent_audit', () => waitSession(created.id, s => s.tasks[0].operation?.status === 'completed'));
    const candidate = session.tasks[0].candidate;
    assert.ok(['passed', 'warning'].includes(candidate?.verification?.status), JSON.stringify(candidate?.verification));
    await request('POST', `/agent-sessions/${created.id}/tasks/${task.id}/decision`, { type: 'accepted', candidateId: candidate.id });
    await waitSession(created.id, s => s.tasks[0].state === 'accepted');
    const summary = await stage('adoption_and_summary', () => request('GET', `/agent-sessions/${created.id}/summary`));
    assert.equal(summary.totals.adoptedCount, 1);
    report.auditStatus = candidate.verification.status; report.passed = true;
  } finally {
    report.finishedAt = new Date().toISOString();
    fs.mkdirSync(path.resolve(__dirname, '../../.worktrees'), { recursive: true });
    fs.writeFileSync(path.resolve(__dirname, '../../.worktrees/workbench-live-smoke.json'), JSON.stringify(report, null, 2));
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await mongoose.disconnect(); await repl.stop();
  }
}
main().catch(error => { console.error('LIVE_SMOKE_FAILED', error.message); process.exitCode = 1; });
