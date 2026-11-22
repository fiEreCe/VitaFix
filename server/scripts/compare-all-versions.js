#!/usr/bin/env node
/**
 * 对比B0、V1、V2结果
 */

const fs = require('fs');
const path = require('path');

const DATA_DIR = 'C:/Users/1/Desktop/精投助手数据集审核-20261122/five-label-v1';
const RUNS_DIR = path.join(DATA_DIR, 'runs');

// 用户裁定的参考标签
const userDecisions = {
  A01: 'direct', A02: 'partial', A03: 'pending', A04: 'transferable',
  A05: 'pending', A06: 'partial', A07: 'none_or_conflict', A08: 'none_or_conflict',
  A09: 'direct', A10: 'partial', A11: 'transferable', A12: 'direct',
  A13: 'pending', A14: 'partial', A15: 'partial', A16: 'pending',
  A17: 'pending', A18: 'pending', A19: 'none_or_conflict', A20: 'transferable',
};

function findLatestRun(version) {
  const runs = fs.readdirSync(RUNS_DIR)
    .filter(d => d.includes(`-dev-${version}`))
    .sort()
    .reverse();
  if (runs.length === 0) return null;
  return path.join(RUNS_DIR, runs[0]);
}

function loadResults(runDir) {
  const resultsPath = path.join(runDir, 'results.jsonl');
  return fs.readFileSync(resultsPath, 'utf-8')
    .trim()
    .split('\n')
    .map(line => JSON.parse(line));
}

function calcMetrics(results) {
  const LABELS = ['direct', 'partial', 'transferable', 'pending', 'none_or_conflict'];
  let correct = 0, total = 0;
  const perClass = {};
  for (const l of LABELS) perClass[l] = { tp: 0, fp: 0, fn: 0 };
  
  for (const r of results) {
    if (r.status !== 'success') continue;
    const truth = userDecisions[r.caseId];
    const pred = r.pred;
    if (!truth) continue;
    total++;
    
    if (truth === pred) {
      correct++;
      perClass[truth].tp++;
    } else {
      perClass[truth].fn++;
      perClass[pred].fp++;
    }
  }
  
  const accuracy = total > 0 ? correct / total : 0;
  let macroF1Sum = 0, classesWithF1 = 0;
  
  for (const l of LABELS) {
    const { tp, fp, fn } = perClass[l];
    const precision = tp + fp > 0 ? tp / (tp + fp) : null;
    const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
    const f1 = precision !== null && precision + recall > 0
      ? 2 * precision * recall / (precision + recall) : 0;
    perClass[l].precision = precision;
    perClass[l].recall = recall;
    perClass[l].f1 = f1;
    if (tp + fp + fn > 0) { macroF1Sum += f1; classesWithF1++; }
  }
  
  return { correct, total, accuracy, macroF1: macroF1Sum / classesWithF1, perClass };
}

function main() {
  const b0Dir = findLatestRun('B0');
  const v1Dir = findLatestRun('V1');
  const v2Dir = findLatestRun('V2');
  
  if (!b0Dir || !v1Dir || !v2Dir) {
    console.error('未找到B0、V1或V2运行记录');
    process.exit(1);
  }
  
  console.log(`B0: ${b0Dir}`);
  console.log(`V1: ${v1Dir}`);
  console.log(`V2: ${v2Dir}\n`);
  
  const b0Results = loadResults(b0Dir);
  const v1Results = loadResults(v1Dir);
  const v2Results = loadResults(v2Dir);
  
  const b0Metrics = calcMetrics(b0Results);
  const v1Metrics = calcMetrics(v1Results);
  const v2Metrics = calcMetrics(v2Results);
  
  console.log('=== 总体对比 ===');
  console.log(`B0: ${b0Metrics.correct}/${b0Metrics.total} (${(b0Metrics.accuracy*100).toFixed(1)}%), Macro-F1=${b0Metrics.macroF1.toFixed(4)}`);
  console.log(`V1: ${v1Metrics.correct}/${v1Metrics.total} (${(v1Metrics.accuracy*100).toFixed(1)}%), Macro-F1=${v1Metrics.macroF1.toFixed(4)}`);
  console.log(`V2: ${v2Metrics.correct}/${v2Metrics.total} (${(v2Metrics.accuracy*100).toFixed(1)}%), Macro-F1=${v2Metrics.macroF1.toFixed(4)}`);
  console.log(`\n提升:`);
  console.log(`  B0→V1: +${((v1Metrics.accuracy - b0Metrics.accuracy)*100).toFixed(1)}pp, F1+${(v1Metrics.macroF1 - b0Metrics.macroF1).toFixed(4)}`);
  console.log(`  B0→V2: +${((v2Metrics.accuracy - b0Metrics.accuracy)*100).toFixed(1)}pp, F1+${(v2Metrics.macroF1 - b0Metrics.macroF1).toFixed(4)}`);
  console.log(`  V1→V2: +${((v2Metrics.accuracy - v1Metrics.accuracy)*100).toFixed(1)}pp, F1+${(v2Metrics.macroF1 - v1Metrics.macroF1).toFixed(4)}`);
  
  console.log('\n=== 每类F1对比 ===');
  console.log('| 类别 | B0 F1 | V1 F1 | V2 F1 |');
  console.log('|------|-------|-------|-------|');
  for (const l of ['direct', 'partial', 'transferable', 'pending', 'none_or_conflict']) {
    const b0 = b0Metrics.perClass[l].f1;
    const v1 = v1Metrics.perClass[l].f1;
    const v2 = v2Metrics.perClass[l].f1;
    console.log(`| ${l} | ${b0.toFixed(2)} | ${v1.toFixed(2)} | ${v2.toFixed(2)} |`);
  }
  
  console.log('\n=== 逐条对比 ===');
  console.log('| caseId | 参考 | B0 | V1 | V2 |');
  console.log('|--------|------|----|----|----|');
  
  const b0ByCase = new Map(b0Results.map(r => [r.caseId, r]));
  const v1ByCase = new Map(v1Results.map(r => [r.caseId, r]));
  const v2ByCase = new Map(v2Results.map(r => [r.caseId, r]));
  
  for (const caseId of Object.keys(userDecisions)) {
    const truth = userDecisions[caseId];
    const b0 = b0ByCase.get(caseId);
    const v1 = v1ByCase.get(caseId);
    const v2 = v2ByCase.get(caseId);
    if (!b0 || !v1 || !v2) continue;
    
    console.log(`| ${caseId} | ${truth} | ${b0.pred || '-'} | ${v1.pred || '-'} | ${v2.pred || '-'} |`);
  }
}

main();
