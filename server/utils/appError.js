class AppError extends Error {
  constructor(code, message, {
    status = 400,
    retryable = false,
    expose = true,
    details = null,
  } = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    this.expose = expose;
    this.details = details;
  }
}

const ERROR_MESSAGES = Object.freeze({
  INPUT_NOT_FOUND: '输入不存在或无权访问',
  AGENT_SESSION_NOT_FOUND: '会话不存在或无权访问',
  AGENT_TASK_NOT_FOUND: '任务不存在或无权访问',
  JD_NOT_FOUND: 'JD 不存在或无权访问',
  RESUME_NOT_FOUND: '简历不存在或无权访问',
  ANALYSIS_NOT_FOUND: '分析记录不存在或无权访问',
  SECTION_NOT_FOUND: '未找到对应板块',
  SUPPLEMENT_NOT_FOUND: '补充信息不存在或无权访问',
  INPUT_REQUIRED: '请提供完整输入',
  ANSWER_REQUIRED: '回答不能为空',
  TEXT_REQUIRED: '文本不能为空',
  RESUME_PARSE_INVALID: '简历解析结果不完整或引用无效，请重试',
  AGENT_RESUME_FACTS_EMPTY: '未识别到可分析的工作或项目经历，请补充经历或调整文本后重试',
});

// Compatibility for existing services that throw an application code as Error.message.
const LEGACY_PUBLIC_CODES = new Set([
  ...Object.keys(ERROR_MESSAGES),
  'AGENT_ANALYSIS_CLAIM_LOST',
  'AGENT_ANALYSIS_NOT_STARTABLE',
  'AGENT_FACT_NOT_FOUND',
  'AGENT_FACT_NOT_REFERENCED',
  'AGENT_FACT_NOT_REVIEWABLE',
  'ANSWER_RETRY_NOT_AVAILABLE',
  'CANDIDATE_NOT_ADOPTABLE',
  'EMBEDDING_UNAVAILABLE',
  'FACT_CONFIRMATION_REQUIRED',
  'FACT_CORRECTION_REQUIRED',
  'INVALID_DECISION',
  'INVALID_EVIDENCE_REF',
  'INVALID_FACT_DECISION',
  'INVALID_RETURN_CONTROL_ACTION',
  'RISK_ACKNOWLEDGEMENT_NOT_AVAILABLE',
  'SESSION_EXPIRED',
  'TASK_NOT_RETRYABLE',
  'TASK_RETRY_LIMIT_REACHED',
]);

function errorFromCode(code) {
  const notFound = code.endsWith('_NOT_FOUND');
  const retryable = (
    code.endsWith('_FAILED')
    || code.endsWith('_UNAVAILABLE')
    || code === 'AGENT_ANALYSIS_CLAIM_LOST'
  );
  return new AppError(
    code,
    ERROR_MESSAGES[code] || (retryable ? '操作暂时未完成，请稍后重试' : '操作未完成，请检查输入后重试'),
    {
      status: notFound ? 404 : retryable ? 503 : 400,
      retryable,
    },
  );
}

function toErrorResponse(error) {
  const publicError = error instanceof AppError && error.expose
    ? error
    : !(error instanceof AppError) && LEGACY_PUBLIC_CODES.has(error?.message)
      ? errorFromCode(error.message)
      : new AppError('INTERNAL_ERROR', '服务暂时不可用，请稍后重试', {
        status: 500,
        retryable: true,
      });

  const body = {
    error: {
      code: publicError.code,
      message: publicError.message,
      retryable: publicError.retryable,
    },
  };

  if (publicError.details && typeof publicError.details === 'object' && !Array.isArray(publicError.details)) {
    for (const [key, value] of Object.entries(publicError.details)) {
      if (!['code', 'message', 'retryable', 'requestId'].includes(key)) {
        body.error[key] = value;
      }
    }
  }

  return { status: publicError.status, body };
}

function sendError(res, error) {
  const { status, body } = toErrorResponse(error);
  const requestId = res.locals?.requestId;
  if (requestId) body.error.requestId = requestId;
  return res.status(status).json(body);
}

function publicError(code, message, options) {
  return new AppError(code, message, options);
}

function diagnosticCode(error, fallback = 'INTERNAL_ERROR') {
  const code = error?.code;
  if (Number.isSafeInteger(code) || (typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,47}$/.test(code))) {
    return code;
  }
  return fallback;
}

function logInternalError(context, error) {
  console.error(context, { code: diagnosticCode(error) });
}

module.exports = {
  AppError,
  diagnosticCode,
  errorFromCode,
  logInternalError,
  publicError,
  sendError,
  toErrorResponse,
};
