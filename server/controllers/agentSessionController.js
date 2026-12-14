const AgentSession = require('../models/AgentSession');
const JD = require('../models/JD');
const Resume = require('../models/Resume');
const Supplement = require('../models/Supplement');
const { AgentOrchestrator } = require('../services/agent/agentOrchestrator');
const tools = require('../services/agent/agentToolService');
const { normalizeSupplementItems } = require('../services/agent/supplementEvidence');
const {
  buildSessionListItem,
  buildSessionSummary,
} = require('../services/agent/agentSummary');
const { logInternalError, sendError } = require('../utils/appError');
const { WorkbenchService, workbenchFailure } = require('../services/agent/workbenchService');
const { ANSWER_ASSESSMENT_FAILURE, GENERATION_FAILURE, publicFindings } = require('../services/agent/failureDiagnostics');

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

function taskForResponse(task) {
  const { operation, lastAnswerAssessment, candidate, candidateVersions, selectedExpression, validationRecords, retrieval } = task;
  return {
    ...task,
    ...(operation?.error && { operation: { ...operation, error: workbenchFailure(operation.error) } }),
    ...(lastAnswerAssessment?.error && {
      lastAnswerAssessment: { ...lastAnswerAssessment, error: ANSWER_ASSESSMENT_FAILURE },
    }),
    ...(candidate && { candidate: expressionForResponse(candidate) }),
    ...(selectedExpression && { selectedExpression: expressionForResponse(selectedExpression) }),
    ...(Array.isArray(candidateVersions) && { candidateVersions: candidateVersions.map(expressionForResponse) }),
    ...(Array.isArray(validationRecords) && {
      validationRecords: validationRecords.map(record => Array.isArray(record?.remainingIssues)
        ? { ...record, remainingIssues: publicFindings(record.remainingIssues) }
        : record),
    }),
    ...(retrieval && { retrieval: retrievalForResponse(retrieval) }),
  };
}

function expressionForResponse(expression) {
  const verification = expression?.verification;
  if (!expression) return expression;
  return {
    ...expression,
    ...(expression.generationError && { generationError: GENERATION_FAILURE }),
    ...(Array.isArray(verification?.findings) && {
      verification: { ...verification, findings: publicFindings(verification.findings) },
    }),
  };
}

function retrievalForResponse(retrieval) {
  const value = { ...retrieval };
  for (const key of ['round1', 'round2']) {
    const round = retrieval[key];
    if (Array.isArray(round?.batches)) {
      value[key] = { ...round, batches: round.batches.map(({ runtime, ...batch }) => batch) };
    }
  }
  return value;
}

function sessionForResponse(session) {
  const value = session?.toObject ? session.toObject() : session;
  if (!value || (!Array.isArray(value.tasks) && !value.analysisError)) return value;
  const { analysisClaimToken, ...detail } = value;
  return {
    ...detail,
    ...(value.analysisError && { analysisError: workbenchFailure(value.analysisError) }),
    ...(Array.isArray(value.tasks) && { tasks: value.tasks.map(taskForResponse) }),
  };
}

function positiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

async function loadOwnedInputs(jdId, resumeId, userId, { supplementRepository = Supplement } = {}) {
  const [jd, resume, supplement] = await Promise.all([
    JD.findOne({ _id: jdId, userId }),
    Resume.findOne({ _id: resumeId, userId }),
    // 补充经历按当前用户 + 简历归属读取，其他用户的 Supplement 不会进入快照。
    supplementRepository.findOne({ resumeId, userId }),
  ]);
  if (!jd || !resume) throw new Error('INPUT_NOT_FOUND');
  return {
    jdText: jd.rawText,
    resumeText: resume.rawText,
    // 创建会话时冻结简历解析快照，启动 Agent 时无需再次解析同一份简历。
    resumeParsed: resume.parsed || null,
    parserVersion: resume.parserVersion || '',
    supplements: normalizeSupplementItems(supplement?.items),
  };
}

function createAgentSessionRepository() {
  const persistedFields = [
    'schemaVersion', 'workflowVersion', 'inputVersion', 'documentUnits', 'analysisProgress', 'analysisError',
    'state', 'currentStep', 'currentTaskId', 'inputSnapshot', 'requirements',
    'resumeFacts', 'matches', 'tasks', 'transitions', 'handoff',
  ];
  const persistedChanges = (value) => Object.fromEntries(persistedFields.map((key) => [key, value[key]]));
  return {
    create: async (value) => require('../services/retention').createWithInputs(value, () => new AgentSession(value).save()),
    get: async (id, userId) => AgentSession.findOne({ _id: id, userId }),
    save: async (value, userId) => AgentSession.findOneAndUpdate(
      { _id: value._id || value.id, userId },
      { $set: persistedChanges(value) },
      { new: true, runValidators: true },
    ),
    claimAnalysis: async (id, userId, { fromStates, activeStates, to, event, recoveryEvent, toolName, at, token, expiresAt }) => AgentSession.findOneAndUpdate(
      {
        _id: id,
        userId,
        $or: [
          { state: { $in: fromStates } },
          {
            state: { $in: activeStates },
            $or: [
              { analysisClaimExpiresAt: { $exists: false } },
              { analysisClaimExpiresAt: null },
              { analysisClaimExpiresAt: { $lte: new Date(at) } },
            ],
          },
        ],
      },
      [{
        $set: {
          state: to,
          analysisClaimToken: token,
          // 聚合管道更新不经过 Mongoose 类型转换，这里显式保证写入的是 Date。
          analysisClaimExpiresAt: expiresAt instanceof Date ? expiresAt : new Date(expiresAt),
          transitions: {
            $concatArrays: [
              { $ifNull: ['$transitions', []] },
              [{
                from: '$state',
                to,
                event: { $cond: [{ $in: ['$state', activeStates] }, recoveryEvent, event] },
                toolName,
                at,
              }],
            ],
          },
        },
      }],
      { new: true, updatePipeline: true },
    ),
    async saveAnalysis(value, userId, token, { clearClaim = false } = {}) {
      const updated = await AgentSession.findOneAndUpdate(
        { _id: value._id || value.id, userId, analysisClaimToken: token },
        {
          $set: {
            documentUnits: value.documentUnits,
            analysisProgress: value.analysisProgress,
            analysisError: value.analysisError,
            state: value.state,
            currentStep: value.currentStep,
            inputSnapshot: value.inputSnapshot,
            requirements: value.requirements,
            resumeFacts: value.resumeFacts,
            matches: value.matches,
            tasks: value.tasks,
            transitions: value.transitions,
          },
          ...(clearClaim ? { $unset: { analysisClaimToken: 1, analysisClaimExpiresAt: 1 } } : {}),
        },
        { new: true, runValidators: true },
      );
      if (!updated) throw new Error('AGENT_ANALYSIS_CLAIM_LOST');
      return updated;
    },
    renewAnalysisClaim: async (id, userId, token, expiresAt) => AgentSession.findOneAndUpdate(
      { _id: id, userId, analysisClaimToken: token },
      { $set: { analysisClaimExpiresAt: expiresAt } },
      { new: true },
    ),
    claimWorkbenchTask: async (id, userId, taskId, version, operation) => AgentSession.findOneAndUpdate(
      { _id: id, userId, expiresAt: { $gt: new Date() }, tasks: { $elemMatch: { id: taskId, taskVersion: version,
        $or: [{ 'operation.status': { $ne: 'running' } }, { 'operation.expiresAt': { $lte: new Date().toISOString() } }] } } },
      { $set: { 'tasks.$.operation': operation }, $inc: { 'tasks.$.taskVersion': 1 } }, { new: true },
    ),
    saveWorkbenchTask: async (id, userId, task, operationId) => AgentSession.findOneAndUpdate(
      { _id: id, userId, expiresAt: { $gt: new Date() }, tasks: { $elemMatch: { id: task.id, 'operation.id': operationId } } },
      { $set: { 'tasks.$': task, state: 'task_in_progress' } }, { new: true, runValidators: true },
    ),
    list: async ({ userId, page, pageSize, sort }) => {
      const query = { userId };
      const [records, total] = await Promise.all([
        AgentSession.find(query)
          .select('state currentTaskId tasks.state jdId createdAt updatedAt')
          .populate({
            path: 'jdId',
            select: 'parsed.company parsed.position',
            match: { userId },
          })
          .sort({ updatedAt: sort === 'asc' ? 1 : -1 })
          .skip((page - 1) * pageSize)
          .limit(pageSize)
          .lean(),
        AgentSession.countDocuments(query),
      ]);
      return { records, total };
    },
    getForSummary: async (id, userId) => AgentSession.findOne({ _id: id, userId })
      .select('-inputSnapshot')
      .populate({
        path: 'jdId',
        select: 'parsed.company parsed.position',
        match: { userId },
      })
      .lean(),
  };
}

function createAgentSessionController({ orchestrator, loadInputs, repository, supplementRepository, workbenchEnabled = !orchestrator && process.env.EVIDENCE_WORKBENCH_V2_ENABLED === 'true' } = {}) {
  const store = repository || createAgentSessionRepository();
  const app = orchestrator || new AgentOrchestrator({ repository: store, tools });
  const workbench = new WorkbenchService({ repository: store });
  const dispatch = (kind, legacy) => async (req, res) => {
    try {
      const session = await store.get(req.params.id, req.userId);
      if (!session) throw Error('AGENT_SESSION_NOT_FOUND');
      if (session.schemaVersion !== 2) return legacy ? legacy(req, res) : res.status(400).json({ error: '此操作需要新版本会话。' });
      let action = kind; let data = req.body || {};
      if (kind === 'retry') {
        const task = session.tasks.find(t => t.id === req.params.taskId);
        if (!task?.operation || (task.operation.status !== 'failed' && !(task.operation.status === 'running' && new Date(task.operation.expiresAt) <= new Date()))) throw Error('TASK_NOT_RETRYABLE');
        action = task.operation.kind; data = task.operation.data;
      }
      res.status(202).json(await workbench.taskCommand(req.params.id, req.userId, req.params.taskId, action, data));
    } catch (error) { sendError(res, error); }
  };
  const getInputs = loadInputs || ((jdId, resumeId, userId) => loadOwnedInputs(
    jdId,
    resumeId,
    userId,
    { supplementRepository },
  ));
  const ensureOwned = async (req) => { if (!await store.get(req.params.id, req.userId)) throw new Error('AGENT_SESSION_NOT_FOUND'); };
  const command = (fn) => async (req, res) => {
    try {
      await ensureOwned(req);
      res.json(sessionForResponse(await fn(req)));
    } catch (error) {
      logInternalError('[Agent] command failed', error);
      sendError(res, error);
    }
  };

  return {
    async create(req, res) { try { const { jdId, resumeId } = req.body || {}; if (!jdId || !resumeId) throw new Error('INPUT_REQUIRED'); const input = await getInputs(jdId, resumeId, req.userId); const values = { userId: req.userId, jdId, resumeId, ...input }; const session = workbenchEnabled ? await workbench.create(values) : await app.createSession(values); res.status(201).json({ id: session.id || session._id.toString(), state: session.state, schemaVersion: session.schemaVersion }); } catch (error) { sendError(res, error); } },
    async remove(req, res) {
      try { res.json(await require('../services/retention').service().remove('agent', req.params.id, req.userId)); }
      catch (error) { res.status(503).json({ error: '删除未完成，请重试；服务需要支持事务的 MongoDB。' }); }
    },
    async list(req, res) {
      try {
        const page = positiveInteger(req.query?.page, 1);
        const pageSize = Math.min(positiveInteger(req.query?.pageSize, DEFAULT_PAGE_SIZE), MAX_PAGE_SIZE);
        const sort = req.query?.sort === 'asc' ? 'asc' : 'desc';
        const { records, total } = await store.list({ userId: req.userId, page, pageSize, sort });
        const list = (records || []).map(buildSessionListItem);
        return res.json({
          list,
          total,
          page,
          pageSize,
          totalPages: Math.ceil(total / pageSize),
        });
      } catch (error) {
        return sendError(res, error);
      }
    },
    async get(req, res) { try { const session = await store.get(req.params.id, req.userId); if (!session) throw new Error('AGENT_SESSION_NOT_FOUND'); return res.json(sessionForResponse(session)); } catch (error) { return sendError(res, error); } },
    async summary(req, res) {
      try {
        const session = await store.getForSummary(req.params.id, req.userId);
        if (!session) throw new Error('AGENT_SESSION_NOT_FOUND');
        return res.json(buildSessionSummary(sessionForResponse(session), { jd: session.jdId }));
      } catch (error) {
        return sendError(res, error);
      }
    },
    async start(req, res) {
      try {
        const session = await store.get(req.params.id, req.userId);
        if (!session) throw Error('AGENT_SESSION_NOT_FOUND');
        if (session.schemaVersion !== 2) return command(r => app.startAnalysis(r.params.id, r.userId))(req, res);
        if (session.expiresAt && session.expiresAt <= new Date()) throw Error('SESSION_EXPIRED');
        setImmediate(() => workbench.start(req.params.id, req.userId).catch(() => {}));
        res.status(202).json({ id: req.params.id, state: session.state });
      } catch (error) { sendError(res, error); }
    },
    async units(req, res) { try { const session = await workbench.get(req.params.id, req.userId); res.json({ units: session.documentUnits }); } catch (error) { sendError(res, error); } },
    async taskDetail(req, res) { try { const session = await workbench.get(req.params.id, req.userId); const task = session.tasks.find(t => t.id === req.params.taskId); if (!task) throw Error('AGENT_TASK_NOT_FOUND'); res.json(taskForResponse(task)); } catch (error) { sendError(res, error); } },
    evidenceSelection: dispatch('evidence-selection'),
    localFact: dispatch('local-fact'),
    selectTask: dispatch('select', command((req) => app.selectTask(req.params.id, req.userId, req.params.taskId))),
    answer: dispatch('answers', command((req) => { if (!req.body?.answer?.trim()) throw new Error('ANSWER_REQUIRED'); return app.submitAnswer(req.params.id, req.userId, req.params.taskId, req.body.answer.trim()); })),
    reviewFact: command((req) => app.reviewFact(req.params.id, req.userId, req.params.taskId, req.params.factId, req.body?.decision, req.body?.fact)),
    generate: dispatch('generate', command((req) => app.generateCandidate(req.params.id, req.userId, req.params.taskId))),
    retry: dispatch('retry', command((req) => app.retryCurrentStep(req.params.id, req.userId, req.params.taskId))),
    validateModification: dispatch('validate', command((req) => { if (!req.body?.text?.trim()) throw new Error('TEXT_REQUIRED'); return app.validateModification(req.params.id, req.userId, req.params.taskId, req.body.text); })),
    completeWithRisk: command((req) => app.completeWithRisk(req.params.id, req.userId, req.params.taskId)),
    decide: dispatch('decision', command((req) => app.decide(req.params.id, req.userId, req.params.taskId, req.body))),
    returnControl: command((req) => app.chooseReturnControl(req.params.id, req.userId, req.params.taskId, req.body?.action, req.body?.text)),
    handoff: command((req) => app.getHandoff(req.params.id, req.userId)),
  };
}

module.exports = { createAgentSessionController, createAgentSessionRepository, loadOwnedInputs };
module.exports.default = createAgentSessionController();
