#!/usr/bin/env node
/**
 * 对比B0结果与用户裁定参考标签
 */

const fs = require('fs');
const path = require('path');

const DATA_DIR = 'C:/Users/1/Desktop/精投助手数据集审核-20261122/five-label-v1';
const RUNS_DIR = path.join(DATA_DIR, 'runs');

// 找到最新的B0运行
function findLatestB0Run() {
  const runs = fs.readdirSync(RUNS_DIR)
    .filter(d => d.includes('-dev-B0'))
    .sort()
    .reverse();
  
  if (runs.length === 0) return null;
  return path.join(RUNS_DIR, runs[0]);
}

// 用户裁定的参考标签
const userDecisions = {
  A01: 'direct',
  A02: 'partial',
  A03: 'pending',
  A04: 'transferable',
  A05: 'pending',
  A06: 'partial',
  A07: 'none_or_conflict',
  A08: 'none_or_conflict',
  A09: 'direct',
  A10: 'partial',
  A11: 'transferable',
  A12: 'direct',
  A13: 'pending',  // 用户纠正：不是partial
  A14: 'partial',
  A15: 'partial',
  A16: 'pending',
  A17: 'pending',  // 用户纠正：不是transferable
  A18: 'pending',  // 用户纠正：不是transferable
  A19: 'none_or_conflict',  // 用户纠正：不是transferable
  A20: 'transferable',  // 用户纠正：不是none_or_conflict
};

function main() {
  const runDir = findLatestB0Run();
  if (!runDir) {
    console.error('未找到B0运行记录');
    process.exit(1);
  }
  
  console.log(`分析运行: ${runDir}\n`);
  
  // 读取结果
  const resultsPath = path.join(runDir, 'results.jsonl');
  const results = fs.readFileSync(resultsPath, 'utf-8')
    .trim()
    .split('\n')
    .map(line => JSON.parse(line));
  
  // 对比
  const LABELS = ['direct', 'partial', 'transferable', 'pending', 'none_or_conflict'];
  const confusion = {};
  for (const t of LABELS) {
    confusion[t] = {};
    for (const p of LABELS) {
      confusion[t][p] = 0;
    }
  }
  
  let correct = 0;
  let total = 0;
  const errors = [];
  
  console.log('| caseId | 参考 | B0预测 | 结果 |');
  console.log('|--------|------|--------|------|');
  
  for (const r of results) {
    if (r.status !== 'success') continue;
    
    const truth = userDecisions[r.caseId];
    const pred = r.pred;
    
    if (!truth) continue;
    
    total++;
    confusion[truth][pred]++;
    
    const isCorrect = truth === pred;
    if (isCorrect) correct++;
    
    console.log(`| ${r.caseId} | ${truth} | ${pred} | ${isCorrect ? '✅' : '❌'} |`);
    
    if (!isCorrect) {
      errors.push({
        caseId: r.caseId,
        truth,
        pred,
        reason: r.reason,
      });
    }
  }
  
  console.log('\n=== 汇总 ===');
  console.log(`正确: ${correct}/${total} (${(correct/total*100).toFixed(1)}%)`);
  
  // 计算每类指标
  console.log('\n=== 每类指标 ===');
  console.log('| 类别 | TP | FP | FN | Precision | Recall | F1 |');
  console.log('|------|----|----|----|-----------|--------|----|');
  
  let macroF1Sum = 0;
  let classesWithF1 = 0;
  
  for (const label of LABELS) {
    const tp = confusion[label][label];
    let fp = 0, fn = 0;
    
    for (const t of LABELS) {
      if (t !== label) fp += confusion[t][label];
    }
    for (const p of LABELS) {
      if (p !== label) fn += confusion[label][p];
    }
    
    const precision = tp + fp > 0 ? tp / (tp + fp) : null;
    const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
    const f1 = precision !== null && precision + recall > 0
      ? 2 * precision * recall / (precision + recall)
      : 0;
    
    if (tp + fp + fn > 0) {
      macroF1Sum += f1;
      classesWithF1++;
    }
    
    const precStr = precision !== null ? precision.toFixed(2) : '-';
    console.log(`| ${label} | ${tp} | ${fp} | ${fn} | ${precStr} | ${recall.toFixed(2)} | ${f1.toFixed(2)} |`);
  }
  
  const macroF1 = classesWithF1 > 0 ? macroF1Sum / classesWithF1 : 0;
  console.log(`\nMacro-F1: ${macroF1.toFixed(4)}`);
  
  // 错误分析
  console.log('\n=== 错误分析 ===');
  for (const e of errors) {
    console.log(`\n${e.caseId}: 参考=${e.truth}, B0=${e.pred}`);
    console.log(`  理由: ${e.reason}`);
  }
  
  // 保存分析结果
  const analysisPath = path.join(runDir, 'analysis.json');
  fs.writeFileSync(analysisPath, JSON.stringify({
    total,
    correct,
    accuracy: correct / total,
    macroF1,
    errors,
    confusion,
  }, null, 2), 'utf-8');
  
  console.log(`\n分析结果已保存: ${analysisPath}`);
}

main();
