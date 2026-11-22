/**
 * 五类证据标签数据契约检查
 * 
 * 验证案例对象包含所有必要字段，确保数据完整性。
 * test/stress分区必须显式解封才能访问。
 */

const REQUIRED_FIELDS = [
  'caseId',
  'sourceGroupId',
  'resumeSourceId',
  'jdSourceId',
  'jdTemplateGroupId',
  'language',
  'originType',
  'inputVersion',
  'annotationVersion',
  'split',
  'requirement',
  'candidate',
  'projectContext',
  'sourceSpans',
];

const VALID_SPLITS = ['dev', 'validation', 'test', 'stress'];
const PROTECTED_SPLITS = ['test', 'stress'];

let testUnlocked = false;

function setTestUnlocked(value) {
  testUnlocked = Boolean(value);
}

function isTestUnlocked() {
  return testUnlocked;
}

function validateCase(caseObj) {
  const errors = [];

  // 检查必要字段
  for (const field of REQUIRED_FIELDS) {
    if (!(field in caseObj) || caseObj[field] === undefined || caseObj[field] === null) {
      errors.push(`Missing required field: ${field}`);
    }
  }

  // 检查split有效性
  if (caseObj.split && !VALID_SPLITS.includes(caseObj.split)) {
    errors.push(`Invalid split "${caseObj.split}", must be one of: ${VALID_SPLITS.join(', ')}`);
  }

  // 检查test/stress分区解封
  if (PROTECTED_SPLITS.includes(caseObj.split) && !testUnlocked) {
    errors.push(`Split "${caseObj.split}" requires explicit unlock via setTestUnlocked(true)`);
  }

  // 检查requirement结构
  if (caseObj.requirement) {
    if (!caseObj.requirement.sourceText) {
      errors.push('requirement.sourceText is required');
    }
    if (!Array.isArray(caseObj.requirement.aspects) || caseObj.requirement.aspects.length === 0) {
      errors.push('requirement.aspects must be non-empty array');
    } else {
      // 检查aspect ID唯一性
      const aspectIds = new Set();
      for (const aspect of caseObj.requirement.aspects) {
        if (!aspect.id) {
          errors.push('Each aspect must have an id');
        } else if (aspectIds.has(aspect.id)) {
          errors.push(`Duplicate aspect id: ${aspect.id}`);
        } else {
          aspectIds.add(aspect.id);
        }
        if (!aspect.text) {
          errors.push(`Aspect ${aspect.id} missing text`);
        }
      }
    }
  }

  // 检查candidate结构
  if (caseObj.candidate) {
    if (!caseObj.candidate.sourceText) {
      errors.push('candidate.sourceText is required');
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * 检查来源组隔离：同一sourceGroupId的案例不应跨分区
 */
function validateSourceIsolation(cases) {
  const sourceGroupSplits = new Map();
  const violations = [];

  for (const c of cases) {
    const sg = c.sourceGroupId;
    const split = c.split;
    if (!sourceGroupSplits.has(sg)) {
      sourceGroupSplits.set(sg, new Set());
    }
    sourceGroupSplits.get(sg).add(split);
  }

  for (const [sg, splits] of sourceGroupSplits) {
    if (splits.size > 1) {
      violations.push({
        sourceGroupId: sg,
        splits: Array.from(splits),
        message: `Source group "${sg}" appears in multiple splits: ${Array.from(splits).join(', ')}`,
      });
    }
  }

  return {
    valid: violations.length === 0,
    violations,
  };
}

/**
 * 检查test/stress分区的案例是否全部user_confirmed
 */
function validateTestConfirmed(cases) {
  const violations = [];

  for (const c of cases) {
    if (PROTECTED_SPLITS.includes(c.split)) {
      if (c.referenceStatus !== 'user_confirmed') {
        violations.push({
          caseId: c.caseId,
          split: c.split,
          referenceStatus: c.referenceStatus,
          message: `Case ${c.caseId} in split "${c.split}" must have referenceStatus="user_confirmed"`,
        });
      }
    }
  }

  return {
    valid: violations.length === 0,
    violations,
  };
}

module.exports = {
  validateCase,
  validateSourceIsolation,
  validateTestConfirmed,
  setTestUnlocked,
  isTestUnlocked,
  REQUIRED_FIELDS,
  VALID_SPLITS,
  PROTECTED_SPLITS,
};
