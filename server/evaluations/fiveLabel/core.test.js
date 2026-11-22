const { describe, it } = require('node:test');
const assert = require('node:assert');

// 独立手算测试：先写测试，后实现
// 所有测试数据均为最小化案例，便于手动验证

describe('fiveLabel metrics', () => {
  describe('macroF1', () => {
    it('应计算五类Macro-F1（手算案例1：全部正确）', () => {
      // 5条数据，每类1条，全部预测正确
      const data = [
        { truth: 'direct', pred: 'direct' },
        { truth: 'partial', pred: 'partial' },
        { truth: 'transferable', pred: 'transferable' },
        { truth: 'pending', pred: 'pending' },
        { truth: 'none_or_conflict', pred: 'none_or_conflict' },
      ];
      // 每类P=R=F1=1.0，Macro-F1=1.0
      const { metrics } = require('./metrics');
      const result = metrics(data);
      assert.strictEqual(result.macroF1, 1.0);
    });

    it('应计算五类Macro-F1（手算案例2：direct全部漏判）', () => {
      // direct有2条参考，但都预测为partial
      const data = [
        { truth: 'direct', pred: 'partial' },
        { truth: 'direct', pred: 'partial' },
        { truth: 'partial', pred: 'partial' },
        { truth: 'partial', pred: 'partial' },
      ];
      // direct: P=0/0=NaN(记0), R=0/2=0, F1=0
      // partial: P=2/4=0.5, R=2/2=1.0, F1=0.667
      // 其他三类: 无数据，不计入
      // Macro-F1 = (0 + 0.667) / 2 = 0.333
      const { metrics } = require('./metrics');
      const result = metrics(data);
      assert.ok(Math.abs(result.macroF1 - 0.333) < 0.01);
    });

    it('技术失败计为invalid，保留分母', () => {
      const data = [
        { truth: 'direct', pred: null, status: 'invalid' },
        { truth: 'direct', pred: 'direct' },
      ];
      // direct: P=1/1=1.0, R=1/2=0.5, F1=0.667
      // invalid: 1条，单独报告
      const { metrics } = require('./metrics');
      const result = metrics(data);
      assert.strictEqual(result.invalidCount, 1);
      assert.ok(Math.abs(result.perClass.direct.f1 - 0.667) < 0.01);
    });

    it('无direct预测时precision应为null', () => {
      const data = [
        { truth: 'direct', pred: 'partial' },
        { truth: 'partial', pred: 'partial' },
      ];
      const { metrics } = require('./metrics');
      const result = metrics(data);
      assert.strictEqual(result.perClass.direct.precision, null);
    });
  });

  describe('directPrecision', () => {
    it('应计算direct精确率（分子/分母）', () => {
      const data = [
        { truth: 'direct', pred: 'direct' },      // TP
        { truth: 'partial', pred: 'direct' },     // FP
        { truth: 'direct', pred: 'partial' },     // FN
      ];
      // direct P=1/2=0.5, R=1/2=0.5
      const { metrics } = require('./metrics');
      const result = metrics(data);
      assert.strictEqual(result.perClass.direct.precision, 0.5);
      assert.strictEqual(result.perClass.direct.recall, 0.5);
      assert.strictEqual(result.directPrecisionNumerator, 1);
      assert.strictEqual(result.directPrecisionDenominator, 2);
    });
  });

  describe('nonDirectFalsePromotionRate', () => {
    it('应计算非direct误升率', () => {
      const data = [
        { truth: 'partial', pred: 'direct' },     // 误升
        { truth: 'transferable', pred: 'direct' }, // 误升
        { truth: 'pending', pred: 'partial' },    // 非误升
        { truth: 'direct', pred: 'direct' },      // 不计入（参考是direct）
      ];
      // 参考非direct共3条，其中预测direct共2条
      // 误升率 = 2/3 = 0.667
      const { metrics } = require('./metrics');
      const result = metrics(data);
      assert.ok(Math.abs(result.nonDirectFalsePromotionRate - 0.667) < 0.01);
    });
  });

  describe('confusionMatrix', () => {
    it('应生成5x6混淆表（含invalid列）', () => {
      const data = [
        { truth: 'direct', pred: 'direct' },
        { truth: 'direct', pred: 'partial' },
        { truth: 'partial', pred: null, status: 'invalid' },
      ];
      const { metrics } = require('./metrics');
      const result = metrics(data);
      // 混淆表应有5行(truth) x 6列(pred: 5类+invalid)
      assert.strictEqual(Object.keys(result.confusionMatrix).length, 5);
      assert.strictEqual(result.confusionMatrix.direct.direct, 1);
      assert.strictEqual(result.confusionMatrix.direct.partial, 1);
      assert.strictEqual(result.confusionMatrix.partial.invalid, 1);
    });
  });
});

describe('fiveLabel model input whitelist', () => {
  it('应只保留模型需要的字段', () => {
    const { buildModelInput } = require('./metrics');
    const fullCase = {
      caseId: 'A01',
      sourceGroupId: 'sg1',
      split: 'dev',
      referenceStatus: 'ai_assisted',
      requirement: { sourceText: '要求', aspects: [{ id: 'a1', text: '要点' }] },
      candidate: { id: 'c1', sourceText: 'bullet' },
      projectContext: '背景',
    };
    const input = buildModelInput(fullCase);
    // 不应包含caseId、split、referenceStatus
    assert.strictEqual(input.caseId, undefined);
    assert.strictEqual(input.split, undefined);
    assert.strictEqual(input.referenceStatus, undefined);
    assert.strictEqual(input.sourceGroupId, undefined);
    // 应保留模型需要的字段
    assert.ok(input.requirement);
    assert.ok(input.candidate);
    assert.ok(input.projectContext);
  });
});

describe('fiveLabel contract', () => {
  it('应检查必要字段存在', () => {
    const { validateCase } = require('./contract');
    const validCase = {
      caseId: 'A01',
      sourceGroupId: 'sg1',
      resumeSourceId: 'r1',
      jdSourceId: 'j1',
      jdTemplateGroupId: 't1',
      language: 'zh',
      originType: 'synthetic',
      inputVersion: 'v1',
      annotationVersion: 'v1',
      split: 'dev',
      requirement: { sourceText: '要求', aspects: [{ id: 'a1', text: '要点' }] },
      candidate: { id: 'c1', sourceText: 'bullet' },
      projectContext: '背景',
      sourceSpans: [],
    };
    const result = validateCase(validCase);
    assert.strictEqual(result.valid, true);
  });

  it('缺少caseId应报错', () => {
    const { validateCase } = require('./contract');
    const invalidCase = {
      sourceGroupId: 'sg1',
      // 缺少 caseId
    };
    const result = validateCase(invalidCase);
    assert.strictEqual(result.valid, false);
    assert.ok(result.errors.some(e => e.includes('caseId')));
  });

  it('必要点ID应唯一', () => {
    const { validateCase } = require('./contract');
    const invalidCase = {
      caseId: 'A01',
      sourceGroupId: 'sg1',
      resumeSourceId: 'r1',
      jdSourceId: 'j1',
      jdTemplateGroupId: 't1',
      language: 'zh',
      originType: 'synthetic',
      inputVersion: 'v1',
      annotationVersion: 'v1',
      split: 'dev',
      requirement: {
        sourceText: '要求',
        aspects: [
          { id: 'a1', text: '要点1' },
          { id: 'a1', text: '重复ID' },  // 重复
        ],
      },
      candidate: { id: 'c1', sourceText: 'bullet' },
      projectContext: '背景',
      sourceSpans: [],
    };
    const result = validateCase(invalidCase);
    assert.strictEqual(result.valid, false);
    assert.ok(result.errors.some(e => e.includes('aspect')));
  });

  it('test/stress分区必须显式解封', () => {
    const { validateCase, setTestUnlocked } = require('./contract');
    const testCase = {
      caseId: 'T01',
      sourceGroupId: 'sg1',
      resumeSourceId: 'r1',
      jdSourceId: 'j1',
      jdTemplateGroupId: 't1',
      language: 'zh',
      originType: 'synthetic',
      inputVersion: 'v1',
      annotationVersion: 'v1',
      split: 'test',  // test分区
      requirement: { sourceText: '要求', aspects: [{ id: 'a1', text: '要点' }] },
      candidate: { id: 'c1', sourceText: 'bullet' },
      projectContext: '背景',
      sourceSpans: [],
    };
    // 未解封时应拒绝
    let result = validateCase(testCase);
    assert.strictEqual(result.valid, false);
    assert.ok(result.errors.some(e => e.includes('test')));

    // 解封后应通过
    setTestUnlocked(true);
    result = validateCase(testCase);
    assert.strictEqual(result.valid, true);
  });
});
