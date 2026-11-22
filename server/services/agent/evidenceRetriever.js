const { normalizeText } = require('../../domain/agent/textEvidence');
const synonyms = require('../../data/skill-synonyms.json');

function tokens(text) {
  const normalized = normalizeText(text);
  const result = normalized.match(/[a-z][a-z0-9+#.-]+/g) || [];
  for (const run of normalized.match(/[\u4e00-\u9fff]+/g) || []) for (let i = 0; i < run.length - 1; i++) result.push(run.slice(i, i + 2));
  return result;
}
function cosine(a, b) {
  return a.reduce((sum, v, i) => sum + v * b[i], 0) / Math.sqrt(a.reduce((s, v) => s + v * v, 0) * b.reduce((s, v) => s + v * v, 0));
}
function retrieve(requirement, query, units, vectors) {
  const docs = units.map(u => tokens(u.embeddingText));
  const df = new Map();
  docs.forEach(doc => new Set(doc).forEach(t => df.set(t, (df.get(t) || 0) + 1)));
  const queryTokens = new Set(tokens(requirement.sourceText));
  const lexical = docs.map((doc, i) => {
    let score = doc.reduce((s, t) => s + (queryTokens.has(t) ? Math.log(1 + units.length / (1 + df.get(t))) : 0), 0);
    for (const [key, values] of Object.entries(synonyms)) {
      if (!Array.isArray(values) || key.startsWith('_')) continue;
      const group = [key, ...values].map(normalizeText);
      if (group.some(t => normalizeText(requirement.sourceText).includes(t)) && group.some(t => normalizeText(units[i].embeddingText).includes(t))) score += 2;
    }
    return { id: units[i].id, score };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 12);
  const queries = Array.isArray(query[0]) ? query : [query];
  const semantic = units.map((u, i) => ({ id: u.id, score: Math.max(...queries.map(q => cosine(q, vectors[i]))) })).sort((a, b) => b.score - a.score).slice(0, 12);
  const fused = new Map();
  for (const ranking of [semantic, lexical]) ranking.forEach((v, i) => fused.set(v.id, (fused.get(v.id) || 0) + 1 / (60 + i + 1)));
  return [...fused].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([id]) => id);
}
const RELATED = new Set(['direct', 'partial', 'transferable', 'pending']);
function needsSecondRound(task) {
  return task.retrieval.round1.status === 'completed'
    && !task.judgments.some(j => RELATED.has(j.relation)) && !RELATED.has(task.overallJudgment.relation);
}
module.exports = { retrieve, needsSecondRound, RELATED };
