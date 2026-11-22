/**
 * 五类证据标签评测指标计算
 * 
 * 输入：数组，每项包含 { truth, pred, status? }
 * - truth: 参考标签（五类之一）
 * - pred: 预测标签（五类之一或null）
 * - status: 可选，'invalid'表示技术失败
 * 
 * 输出：{ macroF1, accuracy, perClass, directPrecision*, confusionMatrix, invalidCount, ... }
 */

const LABELS = ['direct', 'partial', 'transferable', 'pending', 'none_or_conflict'];

function metrics(data) {
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error('metrics: data must be non-empty array');
  }

  // 检查重复或未知caseId（由调用方传入caseIds用于去重检查）
  // 这里假设data已经过滤，只计算

  // 统计混淆表
  const confusionMatrix = {};
  for (const truth of LABELS) {
    confusionMatrix[truth] = {};
    for (const pred of LABELS) {
      confusionMatrix[truth][pred] = 0;
    }
    confusionMatrix[truth].invalid = 0;
  }

  let invalidCount = 0;
  let correctCount = 0;
  const total = data.length;

  for (const item of data) {
    const { truth, pred, status } = item;

    if (!LABELS.includes(truth)) {
      throw new Error(`metrics: unknown truth label "${truth}"`);
    }

    if (status === 'invalid' || pred === null) {
      confusionMatrix[truth].invalid++;
      invalidCount++;
    } else {
      if (!LABELS.includes(pred)) {
        throw new Error(`metrics: unknown pred label "${pred}"`);
      }
      confusionMatrix[truth][pred]++;
      if (truth === pred) {
        correctCount++;
      }
    }
  }

  // 计算每类的P/R/F1
  const perClass = {};
  let macroF1Sum = 0;
  let classesWithF1 = 0;

  for (const label of LABELS) {
    let tp = 0, fp = 0, fn = 0;

    // TP: truth=label, pred=label
    tp = confusionMatrix[label][label];

    // FP: truth!=label, pred=label
    for (const truth of LABELS) {
      if (truth !== label) {
        fp += confusionMatrix[truth][label];
      }
    }

    // FN: truth=label, pred!=label（包括invalid）
    for (const pred of LABELS) {
      if (pred !== label) {
        fn += confusionMatrix[label][pred];
      }
    }
    fn += confusionMatrix[label].invalid;

    const precision = tp + fp > 0 ? tp / (tp + fp) : null;
    const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
    const f1 = precision !== null && precision + recall > 0
      ? 2 * precision * recall / (precision + recall)
      : 0;

    perClass[label] = { precision, recall, f1, tp, fp, fn };

    // Macro-F1只计算有数据的类别（有TP或FN或FP）
    if (tp + fp + fn > 0) {
      macroF1Sum += f1;
      classesWithF1++;
    }
  }

  const macroF1 = classesWithF1 > 0 ? macroF1Sum / classesWithF1 : 0;
  const accuracy = total > 0 ? correctCount / total : 0;

  // direct精确率分子分母
  const directPrecisionNumerator = perClass.direct.tp;
  const directPrecisionDenominator = perClass.direct.tp + perClass.direct.fp;

  // 非direct误升率：参考非direct但预测direct / 全部参考非direct
  let nonDirectPredDirect = 0;
  let nonDirectTotal = 0;
  for (const truth of LABELS) {
    if (truth !== 'direct') {
      nonDirectTotal += perClass[truth].tp + perClass[truth].fp + perClass[truth].fn;
      // 这里需要重新算：truth非direct且pred为direct的数量
    }
  }
  // 重新计算非direct误升
  nonDirectPredDirect = 0;
  nonDirectTotal = 0;
  for (const item of data) {
    if (item.truth !== 'direct') {
      nonDirectTotal++;
      if (item.pred === 'direct') {
        nonDirectPredDirect++;
      }
    }
  }
  const nonDirectFalsePromotionRate = nonDirectTotal > 0
    ? nonDirectPredDirect / nonDirectTotal
    : 0;

  return {
    macroF1,
    accuracy,
    correctCount,
    total,
    perClass,
    directPrecisionNumerator,
    directPrecisionDenominator,
    nonDirectFalsePromotionRate,
    confusionMatrix,
    invalidCount,
  };
}

/**
 * 构建模型输入，使用字段白名单
 * 不向prompt传caseId、split、参考标签或originType
 */
function buildModelInput(caseObj) {
  return {
    requirement: caseObj.requirement,
    candidate: caseObj.candidate,
    projectContext: caseObj.projectContext,
    // 可选：sourceSpans用于引用定位，但不包含参考标签
    sourceSpans: caseObj.sourceSpans,
  };
}

module.exports = { metrics, LABELS, buildModelInput };
