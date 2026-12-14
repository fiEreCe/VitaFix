const { diagnosticCode } = require('../../utils/appError');

const GENERATION_FAILURE = '生成暂未完成，请重试。';
const ANSWER_ASSESSMENT_FAILURE = '回答评估暂未完成，请重试。';
const MESSAGES = new Map([
  ['evaluation_unavailable', '候选评估暂不可用，请重试。'],
  ['repair_unavailable', '候选修正暂未完成，请重试。'],
  ['semantic_audit_unavailable', '事实审核暂不可用，请重试。'],
  ['semantic_evaluation_unavailable', '语义验证暂不可用，请重试。'],
]);

function failureFinding(type, error) {
  const finding = { type, message: MESSAGES.get(type) };
  const code = diagnosticCode(error, null);
  if (code !== null) finding.code = code;
  if (error?.finishReason === 'length') finding.finishReason = 'length';
  return finding;
}

function publicFindings(findings) {
  return findings.map(finding => MESSAGES.has(finding?.type) ? failureFinding(finding.type, finding) : finding);
}

module.exports = { ANSWER_ASSESSMENT_FAILURE, GENERATION_FAILURE, failureFinding, publicFindings };
