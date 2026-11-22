const { publicError } = require('../../utils/appError');

function locate(text, quote) {
  let start = text.indexOf(quote);
  if (start >= 0) return { start, end: start + quote.length };
  const offsets = [];
  const compact = []; // offsets below deliberately use UTF-16 indices.
  for (let i = 0; i < text.length; i++) if (!/\s/.test(text[i])) { compact.push(text[i]); offsets.push(i); }
  const needle = quote.replace(/\s/g, '');
  start = compact.join('').indexOf(needle);
  return start < 0 || !needle ? null : { start: offsets[start], end: offsets[start + needle.length - 1] + 1 };
}

function documentUnits(snapshot) {
  const text = snapshot.resumeText;
  const parsed = snapshot.resumeParsed || {};
  const lines = text.split('\n');
  const starts = []; let offset = 0;
  for (const line of lines) { starts.push(offset); offset += line.length + 1; }
  const units = [];
  for (const section of ['experience', 'projects']) {
    (parsed[section] || []).forEach((entry, index) => {
      const projectId = `${section}-${index + 1}`;
      const bullets = entry.bullets?.length ? entry.bullets : [{ text: entry.description }];
      for (const bullet of bullets) {
        if (!bullet.text?.trim()) continue;
        let spans = (bullet.sourceLineIds || []).map(n => ({ start: starts[n - 1], end: (starts[n - 1] ?? 0) + (lines[n - 1]?.length || 0) }))
          .filter(s => Number.isInteger(s.start) && s.end > s.start);
        if (!spans.length) { const span = locate(text, bullet.text); if (span) spans = [span]; }
        if (!spans.length) throw publicError('INPUT_PARSE_FAILED', '部分经历无法定位到简历原文，请纠正识别文本后重新提交。');
        const sourceText = spans.map(s => text.slice(s.start, s.end)).join('\n');
        const projectName = entry.name || entry.company || '未命名经历';
        const roleText = entry.role || entry.position || '';
        units.push({ id: `unit-${units.length + 1}`, projectId, projectName, roleText, timeText: entry.period || '',
          section, sourceText, sourceSpans: spans, sourceSpan: spans[0], source: 'resume', trustBasis: 'user_submission', inputVersion: 1,
          contextText: [projectName, roleText, entry.period].filter(Boolean).join('；'),
          embeddingText: `项目：${projectName}；角色：${roleText}。经历：${sourceText}` });
      }
    });
  }
  (snapshot.supplements || []).filter(s => !s.includedInResume && s.description?.trim()).forEach((s, i) => {
    units.push({ id: `unit-${units.length + 1}`, projectId: `supplement-${i + 1}`, projectName: s.title || '补充经历', roleText: '',
      sourceText: s.description, source: 'supplement', trustBasis: 'user_submission', inputVersion: 1,
      contextText: [s.title, s.period].filter(Boolean).join('；'), embeddingText: `${s.title || ''}：${s.description}` });
  });
  if (!units.length) throw publicError('INPUT_PARSE_FAILED', '没有可分析的经历正文，请补充经历或调整文本。');
  if (units.length > 200) throw publicError('INPUT_LIMIT_EXCEEDED', '简历最多支持 200 条经历，请缩减或拆分后提交。');
  return units;
}

function unitFact(unit) {
  return { id: `fact-${unit.id}`, unitId: unit.id, projectId: unit.projectId, sourceText: unit.sourceText,
    context: unit.projectName, contribution: unit.roleText, action: unit.sourceText,
    source: unit.source, trustBasis: 'user_submission' };
}

module.exports = { documentUnits, locate, unitFact };
