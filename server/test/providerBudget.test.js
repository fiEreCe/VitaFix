const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

process.env.DEEPSEEK_DAILY_REQUEST_LIMIT = '2';
const { createProviderBudget } = require('../services/providerBudget');

test('provider budget reserves attempts atomically across workers and resets by UTC day', async () => {
  const counts = new Map();
  const collection = {
    async updateOne(filter, update, options) {
      const used = counts.get(filter._id) || 0;
      if (used >= filter.used.$lt) {
        if (options?.upsert) throw Object.assign(new Error('duplicate'), { code: 11000 });
        return { matchedCount: 0 };
      }
      counts.set(filter._id, used + update.$inc.used);
      return { matchedCount: used ? 1 : 0, upsertedCount: used ? 0 : 1 };
    },
  };
  let at = new Date('2026-12-14T23:59:00.000Z');
  const options = { collection: () => collection, limits: { deepseek: 2, embedding: 1 }, now: () => at };
  const workerA = createProviderBudget(options);
  const workerB = createProviderBudget(options);
  const outcomes = await Promise.allSettled([workerA('deepseek'), workerB('deepseek'), workerA('deepseek')]);

  assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 2);
  assert.equal(outcomes.find(result => result.status === 'rejected').reason.code, 'AI_DAILY_LIMIT_REACHED');
  await workerA('embedding');
  at = new Date('2026-12-15T00:00:00.000Z');
  await workerB('deepseek');
});

test('DeepSeek counts retries and stops before sending a call beyond its allowance', async (t) => {
  const { DeepSeekService } = require('../services/deepseekService');
  const originalMode = process.env.NODE_ENV;
  const originalDb = mongoose.connection.db;
  t.after(() => {
    if (originalMode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalMode;
    mongoose.connection.db = originalDb;
  });
  process.env.NODE_ENV = 'production';
  let reserved = 0;
  let sent = 0;
  mongoose.connection.db = {
    collection(name) {
      assert.equal(name, 'provider_daily_usage');
      return {
        async updateOne(filter, update, options) {
          assert.equal(options.writeConcern.w, 'majority');
          assert.equal(filter.used.$lt, 2);
          if (reserved >= 2) return { matchedCount: 0, upsertedCount: 0 };
          reserved += update.$inc.used;
          return { matchedCount: 1 };
        },
      };
    },
  };
  const service = new DeepSeekService({
    delay: async () => {},
    client: { post: async () => {
      sent += 1;
      throw Object.assign(new Error('synthetic upstream failure'), { response: { status: 503 } });
    } },
  });

  await assert.rejects(service.chat('synthetic prompt'), { code: 'AI_DAILY_LIMIT_REACHED' });
  assert.equal(reserved, 2);
  assert.equal(sent, 2);
});

test('workbench leaves quota-blocked batches eligible for retry', async (t) => {
  const { WorkbenchModels } = require('../services/agent/workbenchModels');
  const { WorkbenchService } = require('../services/agent/workbenchService');
  const exhaustion = Object.assign(new Error('synthetic allowance exhausted'), { code: 'AI_DAILY_LIMIT_REACHED' });
  const models = new WorkbenchModels({ chatJSON: async () => { throw exhaustion; } });
  t.mock.method(console, 'error', () => {});
  const workbench = new WorkbenchService({ models });
  const unit = { id: 'unit-1', sourceText: 'synthetic evidence' };
  const requirement = { id: 'requirement-1', aspects: [] };
  const round = { candidateUnitIds: [unit.id], batches: [] };
  const session = { documentUnits: [unit], analysisProgress: {} };

  await assert.rejects(workbench.judgeRound(session, { id: 'task-1' }, requirement, round, async () => {}), exhaustion);
  assert.deepEqual(round.batches, []);
  await assert.rejects(models.aggregate(requirement, [{ unitId: unit.id }], [unit]), exhaustion);
});
