const axios = require('axios');
const crypto = require('crypto');
const Cache = require('../../models/EmbeddingCache');
const { publicError } = require('../../utils/appError');
const providerUrl = require('../../utils/providerUrl');
const { reserveProviderCall } = require('../providerBudget');

class EmbeddingService {
  constructor() {
    this.model = process.env.EMBEDDING_MODEL || 'text-embedding-v4';
    this.dimensions = Number(process.env.EMBEDDING_DIMENSIONS || 1024);
  }
  async vectors(texts, session) {
    if (!process.env.EMBEDDING_API_KEY || !process.env.EMBEDDING_BASE_URL) {
      throw publicError('EMBEDDING_UNAVAILABLE', '请在后端配置 EMBEDDING_API_KEY 和 EMBEDDING_BASE_URL 后重试分析。', { status: 503, retryable: true });
    }
    const baseUrl = providerUrl(process.env.EMBEDDING_BASE_URL, 'EMBEDDING_UNAVAILABLE');
    const keys = texts.map(text => ({ userId: session.userId, sessionId: String(session._id || session.id), inputVersion: 1,
      model: `${process.env.EMBEDDING_BASE_URL}|${this.model}`, dimensions: this.dimensions,
      textHash: crypto.createHash('sha256').update(text).digest('hex') }));
    const cached = await Promise.all(keys.map(key => Cache.findOne(key).lean()));
    const result = cached.map(c => c?.vector);
    const missing = result.map((v, i) => v ? -1 : i).filter(i => i >= 0);
    for (let i = 0; i < missing.length; i += 10) {
      const batch = missing.slice(i, i + 10);
      let response;
      for (let attempt = 0; attempt < 2; attempt++) {
        await reserveProviderCall('embedding');
        try {
          response = await axios.post(`${baseUrl}/embeddings`, {
            model: this.model, input: batch.map(index => texts[index]), dimensions: this.dimensions, encoding_format: 'float',
          }, { headers: { Authorization: `Bearer ${process.env.EMBEDDING_API_KEY}` }, timeout: 120000, maxRedirects: 0 });
          break;
        } catch (error) { if (attempt || (error.response && error.response.status < 500 && error.response.status !== 429)) throw publicError('EMBEDDING_UNAVAILABLE', '向量服务暂不可用，请重试本次分析。', { status: 503, retryable: true }); }
      }
      const data = response.data.data;
      if (!Array.isArray(data) || data.length !== batch.length || new Set(data.map(d => d.index)).size !== batch.length) throw Error('EMBEDDING_UNAVAILABLE');
      for (let b = 0; b < batch.length; b++) {
        const vector = data.find(d => d.index === b)?.embedding;
        this.validate(vector);
        result[batch[b]] = vector;
        // A deleted session must never acquire new cached personal data.
        if (!await require('../../models/AgentSession').exists({ _id: session._id || session.id, userId: session.userId })) throw Error('AGENT_SESSION_NOT_FOUND');
        await Cache.updateOne(keys[batch[b]], { $set: { vector, expiresAt: session.expiresAt } }, { upsert: true });
      }
    }
    result.forEach(v => this.validate(v));
    return result;
  }
  validate(v) {
    if (!Array.isArray(v) || v.length !== this.dimensions || v.some(n => !Number.isFinite(n)) || !v.some(n => n !== 0)) throw Error('EMBEDDING_UNAVAILABLE');
  }
}
module.exports = { EmbeddingService };
