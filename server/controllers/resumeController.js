const path = require('path');
const crypto = require('crypto');
const Resume = require('../models/Resume');
const resumeParser = require('../services/resumeParser');
const fileParser = require('../services/fileParser');
const {
  detectHeadings,
  detectLayoutDisorder,
  normalizeResumeText,
  splitLines,
} = require('../services/resumeLayout');
const { AppError, publicError, sendError } = require('../utils/appError');

function ensureRequestId(req, res) {
  const requestId = req.requestId || `resume_${crypto.randomUUID()}`;
  req.requestId = requestId;
  if (res.locals) res.locals.requestId = res.locals.requestId || requestId;
  return requestId;
}

function createStats({ requestId, fileType, fileSize = 0 }) {
  return {
    requestId,
    fileType,
    fileSize,
    textLength: 0,
    extractMs: 0,
    queueMs: 0,
    aiCallMs: 0,
    aiAttempts: 0,
    saveMs: 0,
    totalMs: 0,
    parserVersion: resumeParser.parserVersion,
    stage: 'validate',
    status: 'failed',
  };
}

function createDiagnostics(stats) {
  return {
    onQueue: ({ queueMs } = {}) => {
      stats.queueMs += Number(queueMs) || 0;
    },
    onAttempt: (info = {}) => {
      stats.aiAttempts += 1;
      stats.aiCallMs += Number(info.durationMs) || 0;
      if (info.thinking !== undefined) stats.thinking = Boolean(info.thinking);
      if (info.thinkingType) stats.thinkingType = info.thinkingType;
      if (info.errorCode) stats.aiErrorCode = info.errorCode;
    },
  };
}

// 只记录阶段元数据，不记录简历正文、完整提示词和密钥。
function logResumeStage(stats) {
  console.log('[简历解析]', JSON.stringify(stats));
}

function finishStats(stats, startedAt) {
  stats.totalMs = Date.now() - startedAt;
  logResumeStage(stats);
}

/**
 * 粘贴文本 → 规范化 → AI 解析 → 保存
 */
exports.create = async (req, res) => {
  const requestId = ensureRequestId(req, res);
  const startedAt = Date.now();
  const stats = createStats({ requestId, fileType: 'text' });

  try {
    const input = req.body?.rawText;
    if (!input || !String(input).trim()) {
      stats.errorCode = 'RESUME_TEXT_REQUIRED';
      finishStats(stats, startedAt);
      return sendError(res, publicError('RESUME_TEXT_REQUIRED', '简历文本不能为空', { status: 400 }));
    }

    const rawText = String(input);
    if (rawText.length > 50000) return sendError(res, publicError('INPUT_LIMIT_EXCEEDED', '简历最多 50,000 字符，请缩减后提交。'));
    const text = normalizeResumeText(rawText);
    stats.fileSize = Buffer.byteLength(rawText, 'utf8');
    stats.textLength = text.length;

    // AI自动解析简历板块；失败时保留可重试错误，不保存半成品。
    let parsed;
    stats.stage = 'parse';
    try {
      parsed = await resumeParser.parse(text, {
        requestId,
        diagnostics: createDiagnostics(stats),
      });
    } catch (error) {
      stats.errorCode = error.code || error.name || 'RESUME_AI_UNAVAILABLE';
      if (error.debugReason) stats.parseReason = error.debugReason;
      if (error.debugMeta) stats.parseMeta = error.debugMeta;
      finishStats(stats, startedAt);
      console.error('简历解析失败:', error);
      if (error instanceof AppError) return sendError(res, error);
      return sendError(res, publicError(
        'RESUME_AI_UNAVAILABLE',
        '简历 AI 解析失败，请稍后重试',
        { status: 503, retryable: true },
      ));
    }

    stats.stage = 'save';
    const saveStartedAt = Date.now();
    const resume = new Resume({
      userId: req.userId,
      rawText: text,
      parserVersion: resumeParser.parserVersion,
      parsed,
    });
    await resume.save();
    stats.saveMs = Date.now() - saveStartedAt;

    stats.stage = 'completed';
    stats.status = 'success';
    finishStats(stats, startedAt);

    res.status(201).json({
      id: resume._id,
      rawText: text,
      parsed,
      parserVersion: resumeParser.parserVersion,
      requestId,
    });
  } catch (error) {
    stats.errorCode = error.code || error.name || 'INTERNAL_ERROR';
    finishStats(stats, startedAt);
    console.error('简历解析失败:', error);
    sendError(res, error);
  }
};

/**
 * 上传简历文件 → 提取文字 → 规范化 → AI解析板块 → 保存
 */
exports.upload = async (req, res) => {
  const requestId = ensureRequestId(req, res);
  const startedAt = Date.now();
  const ext = req.file ? path.extname(req.file.originalname).toLowerCase() : '';
  const stats = createStats({
    requestId,
    fileType: ext || 'unknown',
    fileSize: req.file?.size || 0,
  });

  try {
    if (!req.file) {
      stats.errorCode = 'RESUME_FILE_REQUIRED';
      finishStats(stats, startedAt);
      console.log(`[简历上传 ${requestId}] 未收到文件`);
      return sendError(res, publicError('RESUME_FILE_REQUIRED', '请上传简历文件', { status: 400 }));
    }

    const allowedExts = ['.pdf', '.docx', '.txt'];
    if (!allowedExts.includes(ext)) {
      stats.errorCode = 'RESUME_FILE_TYPE_UNSUPPORTED';
      finishStats(stats, startedAt);
      console.log(`[简历上传 ${requestId}] 类型不支持 ext=${ext} size=${req.file.size}`);
      return sendError(res, publicError(
        'RESUME_FILE_TYPE_UNSUPPORTED',
        `不支持的文件格式 ${ext}，请上传 PDF、DOCX 或 TXT 文件`,
        { status: 400 },
      ));
    }

    console.log(`[简历上传 ${requestId}] 收到文件 ext=${ext} size=${req.file.size}`);

    // 1. 从文件中提取文本
    stats.stage = 'extract';
    const extractStartedAt = Date.now();
    let extracted;
    try {
      extracted = await fileParser.extractText(req.file.buffer, ext);
    } catch (error) {
      stats.extractMs = Date.now() - extractStartedAt;
      stats.errorCode = error.code || error.name || 'RESUME_EXTRACT_FAILED';
      finishStats(stats, startedAt);
      return sendError(res, error);
    }
    stats.extractMs = Date.now() - extractStartedAt;

    // 2. 轻量规范化；保存后的 rawText 与模型使用的行号保持一致
    const rawText = normalizeResumeText(extracted);
    if (rawText.length > 50000) return sendError(res, publicError('INPUT_LIMIT_EXCEEDED', '简历最多 50,000 字符，请缩减或拆分文件。'));
    stats.textLength = rawText.length;
    if (!rawText.trim()) {
      stats.errorCode = 'RESUME_TEXT_EMPTY';
      finishStats(stats, startedAt);
      return sendError(res, publicError(
        'RESUME_TEXT_EMPTY',
        '简历中未提取到有效文字，请上传包含文字的简历文件',
        { status: 400 },
      ));
    }

    // PDF 版面乱序检测：在调用 AI 前拦截明显错序的文本流
    const force = String(req.query?.force || '') === '1';
    let layout = { suspicious: false, signals: [] };
    if (ext === '.pdf') {
      stats.stage = 'layout_check';
      const lines = splitLines(rawText);
      layout = detectLayoutDisorder(lines, detectHeadings(lines));
      stats.layoutSignals = layout.signals;
      stats.layoutForced = force;
      if (layout.suspicious && !force) {
        stats.errorCode = 'RESUME_LAYOUT_DISORDERED';
        finishStats(stats, startedAt);
        return sendError(res, publicError(
          'RESUME_LAYOUT_DISORDERED',
          '检测到 PDF 文字顺序可能错乱，建议上传 DOCX 或按阅读顺序粘贴文本',
          {
            status: 422,
            details: {
              canForce: true,
              signals: layout.signals,
            },
          },
        ));
      }
    }

    // 3. AI解析简历板块
    stats.stage = 'parse';
    console.log(`[简历上传 ${requestId}] AI 解析开始 textLength=${rawText.length}`);
    let parsed;
    try {
      parsed = await resumeParser.parse(rawText, {
        requestId,
        diagnostics: createDiagnostics(stats),
      });
      console.log(`[简历上传 ${requestId}] AI 解析完成`);
    } catch (error) {
      stats.errorCode = error.code || error.name || 'RESUME_AI_UNAVAILABLE';
      if (error.debugReason) stats.parseReason = error.debugReason;
      if (error.debugMeta) stats.parseMeta = error.debugMeta;
      finishStats(stats, startedAt);
      console.error(`[简历上传 ${requestId}] AI 解析失败`, error);
      if (error instanceof AppError) return sendError(res, error);
      return sendError(res, publicError(
        'RESUME_AI_UNAVAILABLE',
        '简历 AI 解析失败，请稍后重试',
        { status: 503, retryable: true },
      ));
    }

    // 4. 保存
    stats.stage = 'save';
    const saveStartedAt = Date.now();
    const resume = new Resume({
      userId: req.userId,
      rawText,
      parserVersion: resumeParser.parserVersion,
      parsed,
    });
    await resume.save();
    stats.saveMs = Date.now() - saveStartedAt;
    console.log(`[简历上传 ${requestId}] 保存完成 id=${resume._id}`);

    stats.stage = 'completed';
    stats.status = 'success';
    finishStats(stats, startedAt);

    const response = {
      id: resume._id,
      rawText,
      parsed,
      parserVersion: resumeParser.parserVersion,
      fileName: req.file.originalname,
      requestId,
    };
    if (layout.suspicious) {
      response.layoutWarning = { signals: layout.signals };
    }
    res.status(201).json(response);
  } catch (error) {
    stats.errorCode = error.code || error.name || 'INTERNAL_ERROR';
    finishStats(stats, startedAt);
    console.error(`[简历上传 ${requestId}] 失败`, error);
    sendError(res, error);
  }
};

exports.update = async (req, res) => {
  try {
    const { parsed } = req.body;
    const resume = await Resume.findOneAndUpdate(
      { _id: req.params.id, userId: req.userId },
      { parsed, updatedAt: new Date() },
      { new: true }
    );
    if (!resume) {
      return sendError(res, publicError('RESUME_NOT_FOUND', '简历不存在或无权访问', { status: 404 }));
    }
    res.json(resume);
  } catch (error) {
    sendError(res, error);
  }
};

exports.getById = async (req, res) => {
  try {
    const resume = await Resume.findOne({ _id: req.params.id, userId: req.userId });
    if (!resume) {
      return sendError(res, publicError('RESUME_NOT_FOUND', '简历不存在或无权访问', { status: 404 }));
    }
    res.json(resume);
  } catch (error) {
    sendError(res, error);
  }
};
