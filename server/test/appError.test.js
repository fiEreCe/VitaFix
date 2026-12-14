const test = require('node:test');
const assert = require('node:assert/strict');

const { AppError, logInternalError, toErrorResponse, publicError, sendError } = require('../utils/appError');

test('formats a structured public error', () => {
  const error = new AppError('INPUT_NOT_FOUND', '输入不存在或无权访问', {
    status: 404,
    retryable: false,
  });

  assert.deepEqual(toErrorResponse(error), {
    status: 404,
    body: {
      error: {
        code: 'INPUT_NOT_FOUND',
        message: '输入不存在或无权访问',
        retryable: false,
      },
    },
  });
});

test('unknown errors do not expose internal details', () => {
  const result = toErrorResponse(new Error('database password leaked'));

  assert.equal(result.status, 500);
  assert.equal(result.body.error.code, 'INTERNAL_ERROR');
  assert.equal(result.body.error.message, '服务暂时不可用，请稍后重试');
  assert.equal(result.body.error.retryable, true);
  assert.doesNotMatch(JSON.stringify(result), /password/);
});

test('an unknown uppercase error message is not returned as an application code', () => {
  const result = toErrorResponse(new Error('PRIVATE_BACKEND_DETAIL'));
  assert.equal(result.status, 500);
  assert.equal(result.body.error.code, 'INTERNAL_ERROR');
});

test('internal logs include a diagnostic code without the raw error', (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const failure = Object.assign(new Error('PRIVATE_BACKEND_DETAIL'), { code: 'ERR_NETWORK' });

  logInternalError('provider failed', failure);

  assert.deepEqual(log.mock.calls[0].arguments, ['provider failed', { code: 'ERR_NETWORK' }]);
});

test('non-public application errors do not expose internal details', () => {
  const result = toErrorResponse(new AppError('DATABASE_WRITE_FAILED', 'private detail', {
    status: 503,
    retryable: true,
    expose: false,
  }));

  assert.equal(result.status, 500);
  assert.equal(result.body.error.code, 'INTERNAL_ERROR');
  assert.doesNotMatch(JSON.stringify(result), /private detail|DATABASE_WRITE_FAILED/);
});

test('sendError exposes safe details without overriding core fields', () => {
  const res = {
    locals: {},
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };

  sendError(res, publicError(
    'RESUME_LAYOUT_DISORDERED',
    '检测到 PDF 文字顺序可能错乱，建议上传 DOCX 或按阅读顺序粘贴文本',
    {
      status: 422,
      details: {
        canForce: true,
        signals: ['content_before_first_heading', 'adjacent_headings'],
        code: 'HACKED',
        message: '不应覆盖',
      },
    },
  ));

  assert.equal(res.statusCode, 422);
  assert.deepEqual(res.body.error, {
    code: 'RESUME_LAYOUT_DISORDERED',
    message: '检测到 PDF 文字顺序可能错乱，建议上传 DOCX 或按阅读顺序粘贴文本',
    retryable: false,
    canForce: true,
    signals: ['content_before_first_heading', 'adjacent_headings'],
  });
});
