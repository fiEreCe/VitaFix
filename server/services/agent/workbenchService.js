const crypto = require('crypto');
const { documentUnits, unitFact } = require('./documentUnitService');
const { WorkbenchModels, requireValid } = require('./workbenchModels');
const { EmbeddingService } = require('./embeddingService');
const { retrieve, needsSecondRound, RELATED } = require('./evidenceRetriever');
const { AgentAuditService } = require('./agentAuditService');
const { AUDIT_REVISION_PROMPT } = require('../../utils/promptTemplates');
const { diagnosticCode, publicError } = require('../../utils/appError');
const { isProviderBudgetError } = require('../providerBudget');
const LEASE = 5 * 60 * 1000;
const DONE = new Set(['accepted', 'rejected', 'skipped', 'ready_for_reevaluation', 'completed_with_risk']);
const plain = value => value?.toObject ? value.toObject() : value;
const FAILURE_MESSAGES = new Map([
  ['AI_SCHEMA_INVALID', '模型输出格式不完整，请重试。'],
  ['AI_RESPONSE_TRUNCATED', '模型输出被截断，请重试。'],
  ['AI_RESPONSE_INVALID_JSON', '模型返回内容无法解析，请重试。'],
  ['AI_RESPONSE_EMPTY', '模型本次没有返回内容，请重试。'],
  ['EMBEDDING_UNAVAILABLE', '向量服务暂不可用，请稍后重试。'],
  ['AGENT_ANALYSIS_CLAIM_LOST', '分析执行被中断，请重试。'],
  ['INPUT_PARSE_FAILED', '岗位或简历文本无法解析，请检查输入。'],
  ['INPUT_LIMIT_EXCEEDED', '输入材料超过分析上限，请缩减或拆分后提交。'],
  ['AI_DAILY_LIMIT_REACHED', '今日 AI 调用额度已用完，请明日再试。'],
  ['AI_BUDGET_UNAVAILABLE', '暂时无法确认 AI 用量，请稍后重试。'],
  ['TARGET_REQUIRED', '请先选择需要修改的一条简历原文。'],
  ['GENERATION_LIMIT_REACHED', '本任务已生成三次，可以编辑现有表达或保持原文。'],
  ['GENERATION_NOT_ALLOWED', '当前项目尚无足够支持事实，请补充关键经历或改选证据。'],
]);

function workbenchFailure(error) {
  const knownCode = [error?.code, error?.message].find(code => FAILURE_MESSAGES.has(code));
  return {
    code: knownCode || 'ANALYSIS_FAILED',
    message: FAILURE_MESSAGES.get(knownCode) || '本次处理未完成，请重试；已完成的步骤会保留。',
  };
}

// Every batch fits both the eight-unit limit and a bounded source-text budget.
// Fragment IDs are local to judgment; parent unit IDs remain the public references.
function batches(units) {
  const fragments = units.flatMap(u => {
    const parts = [];
    for (let offset = 0; offset < u.sourceText.length; offset += 4000) parts.push({ ...u, id: `${u.id}#${offset / 4000}`, parentUnitId: u.id, sourceText: u.sourceText.slice(offset, offset + 4000) });
    return parts;
  });
  const result = []; let batch = []; let size = 0;
  for (const fragment of fragments) {
    if (batch.length && (batch.length === 8 || size + fragment.sourceText.length > 12000)) { result.push(batch); batch = []; size = 0; }
    batch.push(fragment); size += fragment.sourceText.length;
  }
  if (batch.length) result.push(batch);
  return result;
}
function mergedJudgments(rounds) {
  const map = new Map();
  for (const item of rounds.flatMap(r => (r.batches || []).flatMap(b => b.items || []))) {
    const id = item.parentUnitId;
    const prev = map.get(id);
    if (!prev) { map.set(id, { ...item, unitId: id }); continue; }
    const conflict = [prev, item].find(i => i.reasonCode === 'explicit_conflict');
    const order = ['none_or_conflict', 'pending', 'transferable', 'partial', 'direct'];
    const best = conflict || (order.indexOf(item.relation) > order.indexOf(prev.relation) ? item : prev);
    map.set(id, { ...best, unitId: id, quotes: [...new Set([...prev.quotes, ...item.quotes])],
      supportedAspectIds: [...new Set([...prev.supportedAspectIds, ...item.supportedAspectIds])],
      missingAspectIds: [...new Set([...prev.missingAspectIds, ...item.missingAspectIds])] });
  }
  return [...map.values()];
}
function updatePresentation(task) {
  task.relation = task.overallJudgment.relation;
  task.relationReasonCode = task.overallJudgment.reasonCode;
  const relevant = task.judgments.filter(j => RELATED.has(j.relation));
  const contributing = task.overallJudgment.evidenceUnitIds || [];
  task.displayUnitIds = [...relevant].sort((a, b) => Number(contributing.includes(b.unitId)) - Number(contributing.includes(a.unitId))
    || Number(b.relation === 'direct') - Number(a.relation === 'direct')
    || b.supportedAspectIds.length - a.supportedAspectIds.length).map(j => j.unitId);
  task.factIds = relevant.map(j => `fact-${j.unitId}`);
  task.evaluationState = 'completed';
}

class WorkbenchService {
  constructor({ repository, models = new WorkbenchModels(), embedding = new EmbeddingService(), audit } = {}) {
    this.store = repository; this.models = models; this.embedding = embedding;
    this.audit = audit || new AgentAuditService({ judge: input => models.ai.chatJSON(AUDIT_REVISION_PROMPT(input), { maxTokens: 8192, rejectTruncated: true, retries: 1, jsonMode: true }) });
  }
  async get(id, userId) {
    const session = plain(await this.store.get(id, userId));
    if (!session) throw Error('AGENT_SESSION_NOT_FOUND');
    if (session.expiresAt && new Date(session.expiresAt) <= new Date()) throw Error('SESSION_EXPIRED');
    return session;
  }
  async create(input) {
    for (const text of [input.jdText, input.resumeText]) {
      if (!text?.trim()) throw publicError('INPUT_PARSE_FAILED', '岗位和简历正文不能为空。');
      if (text.length > 50000) throw publicError('INPUT_LIMIT_EXCEEDED', '每份材料最多 50,000 字符，请缩减或拆分。');
    }
    return this.store.create({ userId: input.userId, jdId: input.jdId, resumeId: input.resumeId, schemaVersion: 2,
      workflowVersion: 'evidence-workbench-1', inputVersion: 1, state: 'draft', currentStep: 'parsing',
      inputSnapshot: { jdText: input.jdText, resumeText: input.resumeText, resumeParsed: input.resumeParsed,
        supplements: input.supplements || [], parserVersion: input.parserVersion, frozenAt: new Date().toISOString() },
      documentUnits: [], requirements: [], tasks: [], transitions: [],
      analysisProgress: { stage: 'parsing', message: '正在读取岗位与简历' },
    });
  }
  async start(id, userId) {
    const session = plain(await this.store.claimAnalysis(id, userId, {
      fromStates: ['draft', 'parsing_failed', 'matching_failed'], activeStates: ['parsing', 'matching'],
      to: 'parsing', event: 'ANALYSIS_STARTED', recoveryEvent: 'ANALYSIS_RECOVERED', toolName: '',
      at: new Date().toISOString(), token: crypto.randomUUID(), expiresAt: new Date(Date.now() + LEASE),
    }));
    if (!session) return;
    const token = session.analysisClaimToken;
    const heartbeat = setInterval(() => this.store.renewAnalysisClaim(id, userId, token, new Date(Date.now() + LEASE)).catch(() => {}), LEASE / 3);
    const save = () => this.store.saveAnalysis(session, userId, token);
    const progress = async (stage, message, taskId) => { session.analysisProgress = { stage, message, taskId }; await save(); };
    try {
      session.analysisError = null;
      if (!session.documentUnits?.length) {
        if (!session.inputSnapshot.resumeParsed) session.inputSnapshot.resumeParsed = await require('../resumeParser').parse(session.inputSnapshot.resumeText);
        session.documentUnits = documentUnits(session.inputSnapshot);
        session.resumeFacts = session.documentUnits.map(unitFact);
        await save();
      }
      if (!session.requirements?.length) { session.requirements = await this.models.requirements(session.inputSnapshot.jdText); await save(); }
      if (!session.tasks?.length) {
        session.tasks = session.requirements.map((r, i) => ({ id: `task-${i + 1}`, requirementId: r.id, taskVersion: 1,
          state: 'pending', effectiveRounds: 0, clarificationUsed: false, localFacts: [], questionHistory: [], generationAttempts: 0, repairAttempts: 0,
          judgments: [], candidateVersions: [], validationRecords: [], factIds: [], evaluationState: 'pending',
          retrieval: { round1: { status: 'not_started' }, round2: { status: 'not_started' } } }));
        await save();
      }
      session.state = 'matching';
      const needsVectors = session.tasks.some(t => t.retrieval.round1.status === 'not_started');
      let vectors;
      if (needsVectors) {
        await progress('retrieving', '正在查找相关经历');
        vectors = await this.embedding.vectors([...session.documentUnits.map(u => u.embeddingText), ...session.requirements.flatMap(r => r.queryTexts || [r.sourceText])], session);
      }
      for (let i = 0; i < session.tasks.length; i++) {
        const task = session.tasks[i]; const requirement = session.requirements.find(r => r.id === task.requirementId);
        if (task.evaluationState === 'completed') continue;
        const first = task.retrieval.round1;
        if (first.status === 'not_started') {
          const queryStart = session.documentUnits.length + session.requirements.slice(0, i).reduce((n, r) => n + (r.queryTexts || [r.sourceText]).length, 0);
          const queryCount = (requirement.queryTexts || [requirement.sourceText]).length;
          Object.assign(first, { status: 'in_progress', operationId: crypto.randomUUID(), roundNumber: 1, inputVersion: 1,
            candidateUnitIds: retrieve(requirement, vectors.slice(queryStart, queryStart + queryCount), session.documentUnits, vectors.slice(0, session.documentUnits.length)), batches: [] });
          first.inputHash = crypto.createHash('sha256').update(JSON.stringify({ requirement, ids: first.candidateUnitIds, version: 1 })).digest('hex');
          await save();
        }
        if (first.status !== 'completed') {
          await progress('judging', `正在判断证据关系（${i + 1}/${session.tasks.length}）`, task.id);
          await this.judgeRound(session, task, requirement, first, save);
          task.judgments = mergedJudgments([first]);
          task.overallJudgment = await this.overall(requirement, task.judgments, session.documentUnits);
          first.status = 'completed'; first.judgedUnitIds = [...first.candidateUnitIds];
          await save();
        }
        const second = task.retrieval.round2;
        if (second.status === 'in_progress' || needsSecondRound(task)) {
          if (second.status === 'not_started') {
            const remaining = session.documentUnits.filter(u => !first.candidateUnitIds.includes(u.id));
            Object.assign(second, { status: remaining.length ? 'in_progress' : 'skipped', roundNumber: 2, inputVersion: 1,
              operationId: crypto.randomUUID(), candidateUnitIds: remaining.map(u => u.id), batches: [],
              ...(remaining.length ? {} : { reason: 'all_units_examined' }) });
            second.inputHash = crypto.createHash('sha256').update(JSON.stringify({ requirement, ids: second.candidateUnitIds, version: 1 })).digest('hex');
            await save();
          }
          if (second.status !== 'skipped' && second.status !== 'completed') {
            await progress('supplementary_search', `正在补查未找到证据的要求（${i + 1}/${session.tasks.length}）`, task.id);
            await this.judgeRound(session, task, requirement, second, save);
            task.judgments = mergedJudgments([first, second]);
            task.overallJudgment = await this.overall(requirement, task.judgments, session.documentUnits);
            second.status = 'completed'; second.judgedUnitIds = [...second.candidateUnitIds];
            await save();
          }
        } else if (second.status === 'not_started') { second.status = 'skipped'; second.reason = 'related_evidence_found'; }
        updatePresentation(task);
        await save();
      }
      session.state = 'evidence_ready'; session.currentStep = 'completed';
      session.analysisProgress = { stage: 'completed', message: '分析完成，进入工作台' };
      await this.store.saveAnalysis(session, userId, token, { clearClaim: true });
    } catch (error) {
      session.analysisError = workbenchFailure(error);
      session.state = session.state === 'matching' ? 'matching_failed' : 'parsing_failed';
      await this.store.saveAnalysis(session, userId, token, { clearClaim: true }).catch(() => {});
    } finally { clearInterval(heartbeat); }
  }
  // 聚合只暴露已判证单元，避免模型引用未判过的 unitId。
  overall(requirement, judgments, units) {
    const judged = new Set(judgments.map(j => j.unitId));
    return this.models.aggregate(requirement, judgments, (units || []).filter(u => judged.has(u.id)));
  }
  async judgeRound(session, task, requirement, round, save) {
    const candidates = round.candidateUnitIds.map(id => session.documentUnits.find(u => u.id === id));
    const groups = batches(candidates);
    for (let i = 0; i < groups.length; i++) {
      if (round.batches.some(b => b.id === `batch-${i + 1}` && b.status === 'completed')) continue;
      let items;
      try {
        items = await this.models.judge(requirement, groups[i]);
      } catch (error) {
        if (isProviderBudgetError(error)) throw error;
        // 单批模型输出不可用时降级为待确认，保证整份分析继续推进。
        const errorCode = diagnosticCode(error, 'AI_SCHEMA_INVALID');
        console.error('[Workbench] judge batch degraded', { taskId: task.id, batch: i + 1, code: errorCode });
        items = groups[i].map(unit => ({
          unitId: unit.id, relation: 'pending', reasonCode: null, quotes: [], supportedAspectIds: [],
          missingAspectIds: (requirement.aspects || []).map(a => a.id), reason: '本次评估未完成，已保留为待确认',
          transferExplanation: null, unclearFields: [],
        }));
        items.runtime = { degraded: true, errorCode };
      }
      round.batches.push({ id: `batch-${i + 1}`, status: 'completed', runtime: items.runtime, items: items.map(item => ({ ...item, parentUnitId: groups[i].find(u => u.id === item.unitId).parentUnitId })) });
      round.completedBatchIds = round.batches.map(b => b.id);
      session.analysisProgress.batch = i + 1; session.analysisProgress.batchCount = groups.length;
      await save();
    }
  }
  async taskCommand(id, userId, taskId, kind, data = {}) {
    const session = await this.get(id, userId);
    if (['draft', 'parsing', 'matching', 'parsing_failed', 'matching_failed'].includes(session.state)) throw publicError('ANALYSIS_NOT_READY', '请先完成整份材料分析。');
    const task = session.tasks.find(t => t.id === taskId);
    if (!task) throw Error('AGENT_TASK_NOT_FOUND');
    const operation = { id: crypto.randomUUID(), kind, data, status: 'running', startedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + LEASE).toISOString() };
    const claimed = await this.store.claimWorkbenchTask(id, userId, taskId, task.taskVersion, operation);
    if (!claimed) throw publicError('TASK_VERSION_CONFLICT', '该任务正在处理，请等待完成后继续。', { status: 409 });
    setImmediate(() => this.executeTask(id, userId, taskId, operation).catch(() => {}));
    return { operationId: operation.id, state: 'processing' };
  }
  async executeTask(id, userId, taskId, operation) {
    const session = await this.get(id, userId);
    const task = session.tasks.find(t => t.id === taskId);
    const requirement = session.requirements.find(r => r.id === task.requirementId);
    const previousTask = structuredClone(task);
    const { kind, data } = operation;
    try {
      if (kind === 'select') {
        requireValid(session.documentUnits.some(u => u.id === data.targetUnitId));
        if (task.selectedTargetUnitId !== data.targetUnitId) task.candidate = null;
        task.selectedTargetUnitId = data.targetUnitId;
        if (!task.judgments.some(j => j.unitId === data.targetUnitId)) {
          const selected = this.target(session, task); const items = [];
          for (const group of batches([selected])) {
            const result = await this.models.judge(requirement, group);
            items.push(...result.map(j => ({ ...j, parentUnitId: selected.id })));
          }
          task.judgments.push(...mergedJudgments([{ batches: [{ items }] }]));
          task.overallJudgment = await this.overall(requirement, task.judgments, session.documentUnits);
          updatePresentation(task);
        }
      } else if (kind === 'evidence-selection') {
        const selected = session.documentUnits.filter(u => data.unitIds?.includes(u.id));
        requireValid(selected.length > 0 && new Set(data.unitIds).size === selected.length);
        const items = [];
        for (const group of batches(selected)) {
          const result = await this.models.judge(requirement, group);
          items.push(...result.map(j => ({ ...j, parentUnitId: group.find(u => u.id === j.unitId).parentUnitId })));
        }
        const extra = mergedJudgments([{ batches: [{ items }] }]);
        task.judgments = [...task.judgments.filter(j => !selected.some(u => u.id === j.unitId)), ...extra];
        task.overallJudgment = await this.overall(requirement, task.judgments, session.documentUnits);
        updatePresentation(task);
      } else if (kind === 'answers' || kind === 'local-fact') {
        await this.supplement(session, task, requirement, data, kind);
      } else if (kind === 'generate' || kind === 'validate') {
        await this.generate(session, task, requirement, data, kind);
      } else if (kind === 'decision') {
        if (data.type === 'accepted') {
          if (task.candidate?.id !== data.candidateId || task.candidate?.targetUnitId !== task.selectedTargetUnitId || !['passed', 'warning'].includes(task.candidate?.verification?.status)) throw Error('CANDIDATE_NOT_ADOPTABLE');
          task.currentText = task.candidate.text;
          task.selectedExpression = { ...task.candidate, targetOriginal: this.target(session, task).sourceText, selectedAt: new Date().toISOString() };
          task.state = 'accepted';
        } else if (data.type === 'keep_original') {
          const target = this.target(session, task);
          task.currentText = target.sourceText;
          task.selectedExpression = { text: target.sourceText, targetUnitId: target.id, contentSource: 'original', verification: { status: 'not_applicable' } };
          task.state = 'ready_for_reevaluation';
        } else if (['skipped', 'rejected'].includes(data.type)) {
          task.state = data.type; task.selectedExpression = null; task.currentText = '';
        } else throw Error('INVALID_DECISION');
      } else throw Error('INVALID_DECISION');
      task.operation = { ...operation, status: 'completed', finishedAt: new Date().toISOString() };
    } catch (error) {
      Object.keys(task).forEach(key => delete task[key]); Object.assign(task, previousTask);
      task.operation = { ...operation, status: 'failed', error: workbenchFailure(error) };
    }
    await this.store.saveWorkbenchTask(id, userId, task, operation.id);
  }
  target(session, task) {
    const target = session.documentUnits.find(u => u.id === task.selectedTargetUnitId);
    if (!target) throw publicError('TARGET_REQUIRED', '请先选择需要修改的一条简历原文。');
    return target;
  }
  async supplement(session, task, requirement, data, kind) {
    if (data.action === 'pause') { task.supplementationPaused = true; task.currentQuestion = ''; return; }
    const answer = String(data.answer || data.text || '').trim();
    if (!answer) throw Error('ANSWER_REQUIRED');
    const previous = kind === 'local-fact' ? task.localFacts.find(f => f.id === data.factId && !f.replaced) : null;
    if (kind === 'local-fact' && !previous) throw Error('INVALID_EVIDENCE_REF');
    const target = previous ? session.documentUnits.find(u => u.id === previous.unitId) : this.target(session, task);
    if (!target) throw Error('INVALID_EVIDENCE_REF');
    const currentQuestion = task.currentQuestion || task.overallJudgment?.reason || '';
    const assessment = await this.models.assessAnswer(requirement, target, currentQuestion, answer);
    task.questionHistory.push({ question: currentQuestion, answer, quality: assessment.quality, at: new Date().toISOString() });
    if (['relevant', 'partial', 'unknown', 'not_done'].includes(assessment.quality) && !data.manual) {
      task.effectiveRounds = Math.min(3, task.effectiveRounds + 1);
    }
    if (assessment.quality === 'off_topic') {
      if (task.clarificationUsed) {
        task.supplementationPaused = true;
        task.currentQuestion = '';
      } else {
        task.clarificationUsed = true;
        task.currentQuestion = assessment.nextQuestion || '你的回答与当前要求不太相关，请说明你在这方面的具体经历。';
      }
      return;
    }
    if (assessment.quality === 'unknown') {
      task.supplementationPaused = true;
      task.currentQuestion = '';
      return;
    }
    if (assessment.quality === 'not_done') {
      task.localFacts.push({
        id: `local-${crypto.randomUUID()}`, unitId: target.id, projectId: target.projectId,
        sourceText: answer, action: assessment.sourceQuote || answer,
        context: target.projectName, contribution: target.roleText,
        source: 'supplement', trustBasis: 'user_submission', scope: 'task',
        quality: 'not_done', replacesFactId: null, isDenial: true,
      });
      task.supplementationPaused = true;
      task.currentQuestion = '';
      task.overallJudgment = await this.overall(requirement, task.judgments, session.documentUnits);
      updatePresentation(task);
      return;
    }
    if (assessment.quality === 'contradictory' && !data.correction) {
      task.currentQuestion = assessment.nextQuestion || `这与已有材料「${target.sourceText.slice(0, 40)}」有不同，请明确本任务应使用哪项事实。`;
      return;
    }
    if (previous) previous.replaced = true;
    task.localFacts.push({
      id: `local-${crypto.randomUUID()}`, unitId: target.id, projectId: target.projectId,
      sourceText: answer, action: assessment.sourceQuote || answer,
      context: target.projectName, contribution: target.roleText,
      source: data.correction ? 'correction' : 'supplement',
      trustBasis: 'user_submission', scope: 'task', quality: assessment.quality,
      replacesFactId: previous?.id || null,
    });
    const overlay = task.localFacts.filter(f => !f.replaced && !f.isDenial).map(f => ({
      id: f.id, projectId: f.projectId, projectName: f.context,
      sourceText: f.sourceText, contextText: session.documentUnits.find(u => u.id === f.unitId)?.contextText || f.context,
    }));
    const judgments = [];
    for (const group of batches(overlay)) {
      const items = await this.models.judge(requirement, group);
      judgments.push(...items.map(j => ({ ...j, unitId: group.find(u => u.id === j.unitId).parentUnitId })));
    }
    task.judgments = [...task.judgments.filter(j => !j.unitId.startsWith('local-')), ...judgments];
    task.overallJudgment = await this.overall(requirement, task.judgments, [...session.documentUnits, ...overlay]);
    updatePresentation(task);
    if (task.candidate) {
      task.candidate.verification = { status: 'unavailable', findings: [{ type: 'evidence_updated', message: '事实依据已更新，请编辑后重新检查或重新生成。' }] };
      if (!task.selectedExpression) task.state = 'pending';
    }
    if (task.effectiveRounds >= 3) {
      task.supplementationPaused = true;
      task.currentQuestion = '';
    } else {
      const q = await this.models.question(requirement, target, task.overallJudgment, task.localFacts.filter(f => !f.replaced));
      task.currentQuestion = q.nextQuestion || '';
      if (!task.currentQuestion) task.supplementationPaused = true;
    }
  }
  async generate(session, task, requirement, data, kind) {
    const target = this.target(session, task);
    const allFacts = [...session.documentUnits.map(unitFact), ...task.localFacts.filter(f => !f.replaced && !f.isDenial)];
    const facts = allFacts.filter(f => f.projectId === target.projectId);
    if (kind === 'generate') {
      if (task.generationAttempts >= 3) throw publicError('GENERATION_LIMIT_REACHED', '本任务已生成三次，可以编辑现有表达或保持原文。');
      const relevant = task.judgments.some(j => ['direct', 'partial', 'transferable'].includes(j.relation)
        && facts.some(f => f.unitId === j.unitId || f.id === j.unitId));
      if (!relevant) throw publicError('GENERATION_NOT_ALLOWED', '当前项目尚无足够支持事实，请补充关键经历或改选证据。');
      task.generationAttempts += 1;
      let candidate = { ...await this.models.revision(requirement, target, facts, task.overallJudgment), id: crypto.randomUUID(), contentSource: 'ai_generated' };
      let verification = await this.audit.verifyRevision({ candidate, facts: facts.filter(f => candidate.factRefs.includes(f.id)).map(f => ({ ...f, confirmation: 'confirmed' })), requirement });
      if (verification.status === 'blocked' && (task.repairAttempts || 0) < 1) {
        task.repairAttempts = (task.repairAttempts || 0) + 1;
        const repaired = await this.models.repair(requirement, target, facts, candidate, verification.findings);
        if (repaired) {
          candidate = { ...repaired, id: crypto.randomUUID(), contentSource: 'ai_generated' };
          verification = await this.audit.verifyRevision({ candidate, facts: facts.filter(f => candidate.factRefs.includes(f.id)).map(f => ({ ...f, confirmation: 'confirmed' })), requirement });
        }
      }
      task.candidate = { ...candidate, verification };
    } else {
      if (!String(data.text || '').trim()) throw Error('TEXT_REQUIRED');
      task.candidate = { text: data.text.trim(), targetUnitId: target.id, id: crypto.randomUUID(), factRefs: facts.map(f => f.id), contentSource: 'user_edited' };
      const verification = await this.audit.verifyRevision({ candidate: task.candidate, facts: facts.filter(f => task.candidate.factRefs.includes(f.id)).map(f => ({ ...f, confirmation: 'confirmed' })), requirement });
      task.candidate.verification = verification;
    }
    task.candidateVersions.push(structuredClone(task.candidate));
    task.initialText = target.sourceText;
    const status = task.candidate.verification.status;
    task.state = ['passed', 'warning'].includes(status) ? 'awaiting_user_decision' : status === 'unavailable' ? 'verification_failed' : 'generation_failed';
  }
}
module.exports = { WorkbenchService, updatePresentation, workbenchFailure, DONE };
