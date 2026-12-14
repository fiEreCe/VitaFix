const test = require('node:test');
const assert = require('node:assert/strict');

const { DeepSeekService } = require('../services/deepseekService');
const config = require('../config');

test('network failures do not copy internal request details into public errors', async () => {
  const marker = 'PRIVATE_REQUEST_DETAIL';
  const error = Object.assign(new Error(marker), {
    code: 'ERR_NETWORK',
    config: { headers: { Authorization: marker } },
  });
  const service = new DeepSeekService({ client: { post: async () => { throw error; } } });

  await assert.rejects(service.chat('synthetic input', {}, 0), (failure) => {
    assert.equal(failure.code, 'ERR_NETWORK');
    assert.doesNotMatch(failure.message, /PRIVATE_REQUEST_DETAIL/);
    assert.equal(failure.config, undefined);
    return true;
  });
});

test('the DeepSeek client does not follow upstream redirects', () => {
  assert.equal(new DeepSeekService().client.defaults.maxRedirects, 0);
});

test('provider diagnostics retain token counts without raw upstream metadata', async (t) => {
  const raw = 'PRIVATE_PROVIDER_DETAIL';
  const attempts = [];
  const log = t.mock.method(console, 'error', () => {});
  const service = new DeepSeekService({
    client: { post: async () => ({
      data: {
        id: raw,
        choices: [{ finish_reason: raw, message: { content: '', [raw]: true } }],
        usage: { prompt_tokens: 5, total_tokens: raw, completion_tokens_details: { reasoning_tokens: 2, private: raw } },
      },
    }) },
  });

  await service.chat('synthetic input', { diagnostics: { onAttempt: attempt => attempts.push(attempt) } }, 0);

  assert.deepEqual(attempts[0].usage, { prompt_tokens: 5, completion_tokens_details: { reasoning_tokens: 2 } });
  assert.doesNotMatch(JSON.stringify([attempts, log.mock.calls]), /PRIVATE_PROVIDER_DETAIL/);
});

test('production DeepSeek clients reject insecure provider URLs with a generic error', (t) => {
  const previousUrl = config.deepseek.apiUrl;
  const previousMode = process.env.NODE_ENV;
  t.after(() => {
    config.deepseek.apiUrl = previousUrl;
    if (previousMode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousMode;
  });
  process.env.NODE_ENV = 'production';
  for (const url of [
    'http://127.0.0.1/v1',
    'https://example.test/v1?token=PRIVATE_REQUEST_DETAIL',
    'https://user:PRIVATE_REQUEST_DETAIL@example.test/v1',
  ]) {
    config.deepseek.apiUrl = url;
    assert.throws(() => new DeepSeekService(), { message: 'DEEPSEEK_URL_INVALID' });
  }
  config.deepseek.apiUrl = 'https://api.deepseek.com/v1';
  assert.equal(new DeepSeekService().client.defaults.baseURL, config.deepseek.apiUrl);

  process.env.NODE_ENV = 'test';
  config.deepseek.apiUrl = 'http://127.0.0.1:4318/v1';
  assert.equal(new DeepSeekService().client.defaults.baseURL, config.deepseek.apiUrl);
});

test('retries inside one acquired slot and releases once', async () => {
  let calls = 0;
  const client = {
    post: async () => {
      calls += 1;
      if (calls < 3) throw Object.assign(new Error('rate limited'), { response: { status: 429 } });
      return { data: { choices: [{ message: { content: 'ok' } }] } };
    },
  };
  const service = new DeepSeekService({ client, delay: async () => {} });
  let acquired = 0;
  let released = 0;
  service._acquireSlot = async () => { acquired += 1; };
  service._releaseSlot = () => { released += 1; };

  assert.equal(await service.chat('prompt', {}, 2), 'ok');
  assert.deepEqual({ calls, acquired, released }, { calls: 3, acquired: 1, released: 1 });
});

test('JSON parse failure never logs the raw model output', async () => {
  const service = new DeepSeekService({
    client: { post: async () => ({ data: { choices: [{ message: { content: 'private resume text' } }] } }) },
    delay: async () => {},
  });
  const original = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args.join(' '));
  await assert.rejects(service.chatJSON('prompt'), (error) => (
    error.code === 'AI_RESPONSE_INVALID_JSON' && /AI 返回结果解析失败/.test(error.message)
  ));
  console.error = original;
  assert.equal(logged.join(' ').includes('private resume text'), false);
});

test('rejectTruncated rejects finish_reason=length even when content is valid JSON', async () => {
  let calls = 0;
  const service = new DeepSeekService({
    client: {
      post: async () => {
        calls += 1;
        return {
          data: {
            id: 'truncated-request',
            choices: [{
              message: { role: 'assistant', content: '{"personalInfo":{}}' },
              finish_reason: 'length',
            }],
            usage: { completion_tokens_details: { reasoning_tokens: 100 } },
          },
        };
      },
    },
    delay: async () => {},
  });

  const original = console.error;
  console.error = () => {};
  try {
    await assert.rejects(
      service.chatJSON('prompt', { rejectTruncated: true }),
      (error) => (
        error.code === 'AI_RESPONSE_TRUNCATED'
        && error.finishReason === 'length'
        && /AI 返回内容被截断/.test(error.message)
      ),
    );
  } finally {
    console.error = original;
  }
  assert.equal(calls, 1, 'truncation should not be retried');
});

test('rejectTruncated rejects finish_reason=length with empty content before parsing', async () => {
  let calls = 0;
  const service = new DeepSeekService({
    client: {
      post: async () => {
        calls += 1;
        return {
          data: {
            id: 'truncated-empty',
            choices: [{
              message: { role: 'assistant', content: '' },
              finish_reason: 'length',
            }],
            usage: { completion_tokens: 1600, completion_tokens_details: { reasoning_tokens: 1600 } },
          },
        };
      },
    },
    delay: async () => {},
  });

  const original = console.error;
  console.error = () => {};
  try {
    await assert.rejects(
      service.chatJSON('prompt', { rejectTruncated: true }),
      (error) => (
        error.code === 'AI_RESPONSE_TRUNCATED'
        && error.finishReason === 'length'
        && error.contentLength === 0
        && error.usage?.completion_tokens_details?.reasoning_tokens === 1600
      ),
    );
  } finally {
    console.error = original;
  }
  assert.equal(calls, 1, 'truncation should not be retried');
});

test('truncated content is still accepted when rejectTruncated is not requested', async () => {
  const service = new DeepSeekService({
    client: {
      post: async () => ({
        data: {
          choices: [{
            message: { role: 'assistant', content: '{"personalInfo":{}}' },
            finish_reason: 'length',
          }],
        },
      }),
    },
    delay: async () => {},
  });

  const result = await service.chatJSON('prompt');
  assert.deepEqual(result, { personalInfo: {} });
});

test('empty content is rejected as a JSON parse failure', async () => {
  const service = new DeepSeekService({
    client: {
      post: async () => ({
        data: {
          choices: [{ message: { role: 'assistant', content: '' }, finish_reason: 'stop' }],
        },
      }),
    },
    delay: async () => {},
  });

  const original = console.error;
  console.error = () => {};
  try {
    await assert.rejects(service.chatJSON('prompt', { rejectTruncated: true }), (error) => (
      error.code === 'AI_RESPONSE_EMPTY' && /AI 返回结果解析失败/.test(error.message)
    ));
  } finally {
    console.error = original;
  }
});

test('timeout errors retain their diagnostic code after wrapping', async () => {
  let calls = 0;
  const service = new DeepSeekService({
    client: {
      post: async () => {
        calls += 1;
        throw Object.assign(new Error('timeout of 120000ms exceeded'), { code: 'ECONNABORTED' });
      },
    },
    delay: async () => {},
  });

  await assert.rejects(service.chatJSON('prompt'), (error) => (
    error.code === 'ECONNABORTED' && /DeepSeek API 请求失败/.test(error.message)
  ));
  assert.equal(calls, 3, 'network errors are retried twice');
});

test('syntactically truncated JSON is rejected', async () => {
  const service = new DeepSeekService({
    client: {
      post: async () => ({
        data: {
          choices: [{
            message: { role: 'assistant', content: '{"personalInfo":{"name":"张' },
            finish_reason: 'stop',
          }],
        },
      }),
    },
    delay: async () => {},
  });

  const original = console.error;
  console.error = () => {};
  try {
    await assert.rejects(service.chatJSON('prompt', { rejectTruncated: true }), /AI 返回结果解析失败/);
  } finally {
    console.error = original;
  }
});
