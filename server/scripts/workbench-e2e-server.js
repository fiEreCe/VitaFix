// Explicit local-only integration harness. Never imported by the production app.
const path = require('path');
process.env.DEEPSEEK_API_URL = 'http://127.0.0.1:4318/v1';
process.env.DEEPSEEK_API_KEY = 'synthetic-local-only';
process.env.EMBEDDING_BASE_URL = 'http://127.0.0.1:4318/v1';
process.env.EMBEDDING_API_KEY = 'synthetic-local-only';
process.env.EMBEDDING_DIMENSIONS = '8';
process.env.EVIDENCE_WORKBENCH_V2_ENABLED = 'true';
process.env.MONGOMS_DOWNLOAD_DIR = path.resolve(__dirname, '../../.worktrees/workbench-e2e/mongodb');
const express = require('express');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require(process.env.MONGO_MEMORY_PACKAGE || 'mongodb-memory-server');
const metrics = { calls: [], failJudge: false };

function modelReply(prompt) {
  const stage = prompt.match(/^WORKBENCH:(\w+)/)?.[1];
  if (stage) {
    const input = JSON.parse(prompt.split('输入数据：\n')[1]);
    metrics.calls.push({ stage, requirementId: input.requirement?.id, candidates: input.candidates?.map(u => u.id) });
    if (stage === 'requirements') return { requirements: input.text.split('\n').filter(Boolean).map(sourceText => ({ sourceText, aspects: [{ id: 'aspect-1', text: sourceText }], linked: false })) };
    if (stage === 'judge') {
      if (metrics.failJudge) { metrics.failJudge = false; return { items: [] }; }
      return { items: input.candidates.map(u => {
        const req = input.requirement.sourceText;
        let relation = 'none_or_conflict';
        if (req.includes('用户研究') && u.sourceText.includes('访谈')) relation = 'partial';
        if (req.includes('数据分析') && u.sourceText.includes('课程')) relation = 'transferable';
        if (req.includes('需求评审') && u.sourceText.includes('跟进评审')) relation = 'pending';
        if (req.includes('容量规划') && u.sourceText.includes('评估机器')) relation = 'direct';
        if (u.sourceText.includes('没有做过')) relation = 'none_or_conflict';
        return { unitId: u.id, relation, reasonCode: relation === 'none_or_conflict' ? u.sourceText.includes('没有做过') ? 'explicit_conflict' : 'no_evidence' : null,
          quotes: [u.sourceText], supportedAspectIds: ['direct', 'partial', 'transferable'].includes(relation) ? ['aspect-1'] : [],
          missingAspectIds: relation === 'direct' ? [] : ['aspect-1'], reason: relation === 'none_or_conflict' ? '当前材料未找到支持证据' : '相关行动有原文依据，职责范围仍需保留',
          transferExplanation: relation === 'transferable' ? '课程场景的数据处理能力可以迁移，不能视为生产经验' : null, unclearFields: [] };
      }) };
    }
    if (stage === 'aggregate') {
      const conflict = input.judgments.find(j => j.reasonCode === 'explicit_conflict');
      const chosen = conflict || input.judgments.find(j => j.relation === 'direct') || input.judgments.find(j => j.relation === 'partial') || input.judgments.find(j => j.relation === 'transferable') || input.judgments.find(j => j.relation === 'pending');
      const relation = chosen?.relation || 'none_or_conflict';
      return { relation, reasonCode: relation === 'none_or_conflict' ? conflict ? 'explicit_conflict' : 'no_evidence' : null,
        reason: chosen?.reason || '当前材料未找到支持证据', evidenceUnitIds: chosen ? [chosen.unitId] : [],
        missingAspectIds: relation === 'direct' ? [] : ['aspect-1'], aspectRelations: [{ aspectId: 'aspect-1', relation }] };
    }
    if (stage === 'answer') {
      // Both question generation and answer assessment use WORKBENCH:answer.
      if (typeof input.answer !== 'string') return { nextQuestion: '', focusAspectId: null };
      return { quality: input.answer.includes('没有做过') ? 'not_done' : input.answer.includes('记不清') ? 'unknown' : 'relevant', sourceQuote: input.answer, nextQuestion: null };
    }
    if (stage === 'revision') {
      const fact = input.facts.find(f => f.unitId === input.target.id);
      return { text: input.target.sourceText.replace(/^\s*[-•]\s*/, ''), targetUnitId: input.target.id, factRefs: [fact.id], claims: [{ text: input.target.sourceText, factRefs: [fact.id] }], rationale: '保留原场景与职责范围', limitations: [] };
    }
    throw Error(`Unexpected stage ${stage}`);
  }
  if (prompt.includes('独立的简历事实安全审核器')) {
    const candidate = JSON.parse(prompt.match(/候选表达（数据）：\s*(\{[^\n]+\})/)[1]);
    return { status: 'passed', findings: [], supportedClaims: [], unsupportedClaims: [], factRefs: candidate.factRefs };
  }
  if (prompt.includes('识别板块、经历和每条 bullet')) {
    const text = prompt.match(/"""\n([\s\S]*?)\n"""/)?.[1] || '';
    const ids = text.split('\n').filter(l => /^\d+\|[-•]/.test(l)).map(l => [Number(l.split('|')[0])]);
    const secondHeading = text.split('\n').find(l => l.includes('外部实习项目'));
    const secondLine = secondHeading ? Number(secondHeading.split('|')[0]) : Infinity;
    const projects = [{ name: '校园预约系统', role: '产品实习生', bulletLineIds: ids.filter(([n]) => n < secondLine) }];
    if (secondHeading) projects.push({ name: '外部实习项目', role: '实习生', bulletLineIds: ids.filter(([n]) => n > secondLine) });
    return { projects, experience: [], education: [], skills: [], certifications: [], personalInfo: {} };
  }
  if (prompt.includes('招聘JD分析专家')) return { company: '合成测试组织', position: '产品岗位', requirements: ['开展用户研究'], responsibilities: [] };
  throw Error('Unexpected synthetic prompt');
}

async function main() {
  const provider = express(); provider.use(express.json({ limit: '10mb' }));
  provider.post('/v1/embeddings', (req, res) => res.json({ data: req.body.input.map((text, index) => ({ index, embedding: text.includes('评估机器') ? [0, 1, 0, 0, 0, 0, 0, 0] : [1, 0, 0, 0, 0, 0, 0, 0] })) }));
  provider.post('/v1/chat/completions', (req, res) => {
    try { res.json({ id: 'synthetic-local', model: 'synthetic', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(modelReply(req.body.messages[0].content)) } }], usage: { prompt_tokens: 100, completion_tokens: 50 } }); }
    catch (error) { res.status(500).json({ error: error.message }); }
  });
  const providerServer = provider.listen(4318, '127.0.0.1');
  const repl = await MongoMemoryReplSet.create({ replSet: { count: 1 }, instanceOpts: [{ port: 0 }] });
  await mongoose.connect(repl.getUri(), { dbName: 'workbench_synthetic' });
  const app = express(); app.use(express.json({ limit: '10mb' }));
  for (const route of ['jd', 'resume', 'supplement', 'analysis', 'agentSession']) {
    app.use(`/api/${route === 'agentSession' ? 'agent-sessions' : route}`, require('../middleware/userId'), require(`../routes/${route}`));
  }
  // 与 app.js 一致：/api/analysis 同时挂分析路由与历史列表路由，缺历史路由会导致历史页加载失败。
  app.use('/api/analysis', require('../middleware/userId'), require('../routes/history'));
  app.post('/api/track', (req, res) => res.json({ ok: true }));
  app.get('/api/e2e/metrics', (req, res) => res.json(metrics));
  app.post('/api/e2e/fail-next-judge', (req, res) => { metrics.failJudge = true; res.json({ ok: true }); });
  app.post('/api/e2e/expire-analysis/:id', async (req, res) => {
    const session = await require('../models/AgentSession').findById(req.params.id);
    const task = session.tasks[0];
    task.evaluationState = 'pending';
    // Simulate interruption after a completed batch, before round aggregation.
    task.retrieval.round1.status = 'in_progress';
    session.markModified('tasks'); session.state = 'matching'; session.analysisClaimToken = 'abandoned'; session.analysisClaimExpiresAt = new Date(0);
    await session.save(); res.json({ ok: true });
  });
  app.use(express.static(path.resolve(__dirname, '../../web/dist')));
  app.get('/', (req, res) => res.sendFile(path.resolve(__dirname, '../../web/dist/index.html')));
  const server = app.listen(4317, '127.0.0.1', () => console.log('WORKBENCH_E2E_READY http://127.0.0.1:4317'));
  app.post('/api/e2e/shutdown', (req, res) => { res.json({ ok: true }); setTimeout(shutdown, 50); });
  async function shutdown() { server.close(); providerServer.close(); await mongoose.disconnect(); await repl.stop(); process.exit(0); }
  process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
}
main().catch(error => { console.error(error); process.exit(1); });
