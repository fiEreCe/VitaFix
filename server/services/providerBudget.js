const mongoose = require('mongoose');
const { logInternalError, publicError } = require('../utils/appError');

function createProviderBudget({ collection, limits, now = () => new Date() }) {
  return async function reserve(provider) {
    const limit = limits[provider];
    if (!Number.isSafeInteger(limit) || limit < 0) {
      throw publicError('AI_BUDGET_UNAVAILABLE', 'AI 用量配置不可用，请联系管理员。', { status: 503 });
    }
    if (limit === 0) throw limitReached();

    const day = now().toISOString().slice(0, 10);
    const filter = { _id: `${provider}:${day}`, used: { $lt: limit } };
    const update = { $inc: { used: 1 } };
    const writeConcern = { w: 'majority' };
    let result;
    try {
      const usage = collection();
      try {
        result = await usage.updateOne(filter, update, { upsert: true, writeConcern });
      } catch (error) {
        if (error.code !== 11000) throw error;
        // A competing worker may have created today's counter, or the cap was reached.
        result = await usage.updateOne(filter, update, { writeConcern });
      }
    } catch (error) {
      logInternalError('AI daily budget check failed', error);
      throw publicError('AI_BUDGET_UNAVAILABLE', '暂时无法确认 AI 用量，请稍后重试。', { status: 503, retryable: true });
    }
    if (!result.matchedCount && !result.upsertedCount) throw limitReached();
  };
}

function limitReached() {
  return publicError('AI_DAILY_LIMIT_REACHED', '今日 AI 调用额度已用完，请明日再试。', { status: 429 });
}

function dailyLimit(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return /^\d+$/.test(value) ? Number(value) : NaN;
}

const reserveProductionCall = createProviderBudget({
  collection: () => mongoose.connection.db.collection('provider_daily_usage'),
  limits: {
    deepseek: dailyLimit(process.env.DEEPSEEK_DAILY_REQUEST_LIMIT, 200),
    embedding: dailyLimit(process.env.EMBEDDING_DAILY_REQUEST_LIMIT, 300),
  },
});

async function reserveProviderCall(provider) {
  if (process.env.NODE_ENV === 'production') await reserveProductionCall(provider);
}

function isProviderBudgetError(error) {
  return error?.code === 'AI_DAILY_LIMIT_REACHED' || error?.code === 'AI_BUDGET_UNAVAILABLE';
}

module.exports = { createProviderBudget, isProviderBudgetError, reserveProviderCall };
