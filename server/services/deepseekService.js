const axios = require('axios');
const config = require('../config');
const { diagnosticCode } = require('../utils/appError');
const providerUrl = require('../utils/providerUrl');
const { reserveProviderCall } = require('./providerBudget');

const FINISH_REASONS = new Set(['stop', 'length', 'content_filter', 'tool_calls', 'insufficient_system_resource']);
const TOKEN_COUNTS = ['prompt_tokens', 'completion_tokens', 'total_tokens', 'prompt_cache_hit_tokens', 'prompt_cache_miss_tokens'];

function tokenCounts(value, fields) {
  const counts = {};
  for (const field of fields) {
    const count = value?.[field];
    if (Number.isSafeInteger(count) && count >= 0) counts[field] = count;
  }
  return counts;
}

function usageMetadata(value) {
  if (!value || typeof value !== 'object') return undefined;
  const usage = tokenCounts(value, TOKEN_COUNTS);
  const reasoning = tokenCounts(value.completion_tokens_details, ['reasoning_tokens']);
  if (Object.keys(reasoning).length) usage.completion_tokens_details = reasoning;
  return usage;
}

class DeepSeekService {
  constructor({ client, delay } = {}) {
    this.client = client || axios.create({
      baseURL: providerUrl(config.deepseek.apiUrl, 'DEEPSEEK_URL_INVALID'),
      headers: {
        Authorization: `Bearer ${config.deepseek.apiKey}`,
        'Content-Type': 'application/json',
      },
      timeout: 120000,
      maxRedirects: 0,
    });
    this.delay = delay || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  static maxConcurrent = 2;
  static activeRequests = 0;
  static requestQueue = [];

  async _acquireSlot() {
    if (DeepSeekService.activeRequests < DeepSeekService.maxConcurrent) {
      DeepSeekService.activeRequests += 1;
      return;
    }
    await new Promise((resolve) => DeepSeekService.requestQueue.push(resolve));
  }

  _releaseSlot() {
    const next = DeepSeekService.requestQueue.shift();
    if (next) next();
    else DeepSeekService.activeRequests -= 1;
  }

  _isRetryable(error) {
    if (error.code === 'AI_RESPONSE_TRUNCATED') return false;
    if (!error.response) return true;
    return error.response.status >= 500 || error.response.status === 429;
  }

  _thinkingOption(options) {
    // 只在调用方显式传入时发送，避免改变其他功能的默认行为。
    // 部署的模型/接口不支持该参数时，用 DEEPSEEK_THINKING_CONTROL=off 关闭发送。
    if (!options.thinking) return null;
    if (String(config.deepseek.thinkingControl || '').toLowerCase() === 'off') return null;
    return options.thinking;
  }

  _buildPayload(prompt, options) {
    const payload = {
      model: options.model || config.deepseek.model,
      messages: [{ role: 'user', content: prompt }],
      temperature: options.temperature ?? 0.1,
      max_tokens: options.maxTokens || 4096,
    };
    if (options.jsonMode) payload.response_format = { type: 'json_object' };
    const thinking = this._thinkingOption(options);
    if (thinking) payload.thinking = thinking;
    return payload;
  }

  _publicError(error) {
    const status = error.response?.status;
    const code = diagnosticCode(error, 'DEEPSEEK_REQUEST_FAILED');
    let message = Number.isInteger(status)
      ? `DeepSeek API 请求失败: ${status}`
      : 'DeepSeek API 请求失败，请稍后重试';
    if (code === 'AI_RESPONSE_TRUNCATED') message = 'AI 返回内容被截断';
    const wrapped = new Error(message);
    // 保留诊断信息，调用方需要区分截断、非法 JSON、超时和契约失败。
    wrapped.code = code;
    if (wrapped.code === 'AI_RESPONSE_TRUNCATED') {
      for (const key of ['finishReason', 'usage', 'model', 'contentLength', 'durationMs']) {
        wrapped[key] = error[key];
      }
    }
    return wrapped;
  }

  _notifyDiagnostics(options, name, payload) {
    const callback = options?.diagnostics?.[name];
    if (typeof callback !== 'function') return;
    try {
      callback(payload);
    } catch (error) {
      // 诊断回调不能影响主流程，也不记录正文/提示词。
      console.error('[DeepSeek] diagnostics 回调失败', { name, errorName: error?.name });
    }
  }

  async chat(prompt, options = {}, retries = 2) {
    const queuedAt = Date.now();
    await this._acquireSlot();
    this._notifyDiagnostics(options, 'onQueue', { queueMs: Date.now() - queuedAt });
    try {
      for (let attempt = 0; attempt <= retries; attempt += 1) {
        await reserveProviderCall('deepseek');
        const startedAt = Date.now();
        const payload = this._buildPayload(prompt, options);
        const attemptInfo = {
          attempt: attempt + 1,
          thinking: Boolean(payload.thinking),
          thinkingType: payload.thinking?.type,
        };
        try {
          const response = await this.client.post('/chat/completions', payload);
          const durationMs = Date.now() - startedAt;
          const choice = response.data?.choices?.[0];
          const content = typeof choice?.message?.content === 'string' ? choice.message.content : '';
          const text = content.trim();
          const reason = choice?.finish_reason;
          const finishReason = FINISH_REASONS.has(reason) ? reason : undefined;
          const usage = usageMetadata(response.data?.usage);
          const truncated = options.rejectTruncated && finishReason === 'length';

          if (truncated || !text) {
            console.error(truncated ? '[DeepSeek] 返回内容被截断' : '[DeepSeek] 返回空内容', {
              finishReason,
              maxTokens: payload.max_tokens,
              promptChars: prompt.length,
              contentLength: content.length,
              durationMs,
              usage,
            });
          }
          if (truncated) {
            const error = new Error('AI 返回内容被截断');
            error.code = 'AI_RESPONSE_TRUNCATED';
            error.finishReason = finishReason;
            error.usage = usage;
            error.model = payload.model;
            error.contentLength = content.length;
            error.durationMs = durationMs;
            throw error;
          }

          this._notifyDiagnostics(options, 'onAttempt', {
            ...attemptInfo,
            durationMs,
            finishReason,
            usage,
          });
          return text;
        } catch (error) {
          const status = error?.response?.status;
          this._notifyDiagnostics(options, 'onAttempt', {
            ...attemptInfo,
            durationMs: Date.now() - startedAt,
            errorCode: diagnosticCode(error, 'DEEPSEEK_REQUEST_FAILED'),
            status: Number.isInteger(status) ? status : undefined,
          });
          if (attempt === retries || !this._isRetryable(error)) throw this._publicError(error);
          await this.delay(1000 * (attempt + 1));
        }
      }
    } finally {
      this._releaseSlot();
    }
  }

  async chatJSON(prompt, options = {}) {
    const text = await this.chat(prompt, options, options.retries ?? 2);
    try {
      const jsonMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/) || text.match(/\{[\s\S]*\}/);
      return JSON.parse((jsonMatch ? jsonMatch[1] || jsonMatch[0] : text).trim());
    } catch (error) {
      console.error('Failed to parse AI response as JSON:', { errorName: error.name, responseLength: text.length });
      const wrapped = new Error('AI 返回结果解析失败，请重试');
      wrapped.code = text ? 'AI_RESPONSE_INVALID_JSON' : 'AI_RESPONSE_EMPTY';
      throw wrapped;
    }
  }

  async vision(base64Image, mimeType = 'image/png', prompt = '请提取图片中的文字') {
    await reserveProviderCall('deepseek');
    try {
      const response = await this.client.post('/chat/completions', {
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: `data:${mimeType};base64,${base64Image}` } },
        ] }],
        temperature: 0.1,
        max_tokens: 4096,
      });
      return response.data.choices[0].message.content.trim();
    } catch (error) {
      throw this._publicError(error);
    }
  }
}

const deepseekService = new DeepSeekService();
module.exports = deepseekService;
module.exports.DeepSeekService = DeepSeekService;
