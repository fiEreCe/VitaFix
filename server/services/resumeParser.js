const deepseekService = require('./deepseekService');
const { RESUME_PARSE_PROMPT } = require('../utils/promptTemplates');
const { publicError } = require('../utils/appError');
const {
  assembleText,
  buildLineSections,
  detectHeadings,
  headingRanges,
  normalizeResumeText,
  numberLines,
  sliceText,
  splitLines,
  validLineIds,
} = require('./resumeLayout');

const PARSER_VERSION = 'resume-basic-v1';
const BULLET_SECTIONS = new Set(['experience', 'projects']);
const CONTROL_CHAR_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

const EMPTY_RESULT_ERROR = () => publicError(
  'RESUME_AI_EMPTY_RESULT',
  '未能从简历中识别出有效内容，请检查文件或稍后重试',
  { status: 503, retryable: true },
);

const INVALID_RESULT_ERROR = (reason = 'invalid_result', meta) => {
  const error = publicError(
    'RESUME_PARSE_INVALID',
    '简历解析结果不完整或引用无效，请重试',
    { status: 503, retryable: true },
  );
  // 仅用于服务端诊断日志，不返回给客户端，也不包含简历正文。
  error.debugReason = reason;
  if (meta) error.debugMeta = meta;
  return error;
};

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sanitizeString(value) {
  return typeof value === 'string' ? value.replace(CONTROL_CHAR_RE, '').trim() : '';
}

function sanitizeStringArray(value) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw INVALID_RESULT_ERROR();
  return value
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean);
}

function sanitizePersonalInfo(value) {
  const info = isPlainObject(value) ? value : {};
  return Object.fromEntries(
    ['name', 'phone', 'email'].map((key) => [key, sanitizeString(info[key])]),
  );
}

function sanitizeEducation(value) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw INVALID_RESULT_ERROR();
  return value
    .filter(isPlainObject)
    .map((item) => ({
      school: sanitizeString(item.school),
      major: sanitizeString(item.major),
      degree: sanitizeString(item.degree),
      period: sanitizeString(item.period),
      description: sanitizeString(item.description),
    }))
    .filter((item) => item.school || item.major || item.degree || item.period || item.description);
}

/**
 * 模型返回的 bullet 引用可能是：
 * - [[8, 9], [10]]（新契约，推荐）
 * - [{ sourceLineIds: [8, 9] }, ...]
 * - [{ text: '原文' }] / ['原文']（兼容直接返回正文的旧格式）
 */
function bulletRefsOf(raw) {
  const source = raw.bulletLineIds ?? raw.bullets ?? [];
  if (source == null) return [];
  if (!Array.isArray(source)) throw INVALID_RESULT_ERROR();
  return source;
}

function descriptionLineIdsOf(raw) {
  if (raw.descriptionLineIds == null) return null;
  if (!Array.isArray(raw.descriptionLineIds)) throw INVALID_RESULT_ERROR();
  return raw.descriptionLineIds.length ? raw.descriptionLineIds : null;
}

function assertBulletLineAllowed({ lineIds, lines, lineSections, usedLines }) {
  if (!validLineIds(lineIds, lines.length)) {
    throw INVALID_RESULT_ERROR('bullet_line_invalid');
  }
  const local = new Set();
  for (const lineId of lineIds) {
    if (local.has(lineId)) {
      throw INVALID_RESULT_ERROR('bullet_line_duplicate_in_bullet', { lineId });
    }
    local.add(lineId);

    const section = lineSections[lineId - 1];
    // 标题行、个人评价、教育/技能/证书以及其他内容不能成为经历 bullet。
    if (section?.isHeading) {
      throw INVALID_RESULT_ERROR('bullet_line_is_heading', { lineId });
    }
    if (section && !BULLET_SECTIONS.has(section.key)) {
      throw INVALID_RESULT_ERROR('bullet_line_cross_section', {
        lineId,
        section: section.key,
      });
    }
    if (usedLines.has(lineId)) {
      throw INVALID_RESULT_ERROR('bullet_line_used_by_another_entry', { lineId });
    }
  }
}

function buildBullets(raw, { prefix, entryIndex, lines, lineSections, usedLines }) {
  const refs = bulletRefsOf(raw);
  const bullets = [];

  refs.forEach((ref, bulletIndex) => {
    const id = `${prefix}-${entryIndex + 1}-b${bulletIndex + 1}`;
    if (Array.isArray(ref)) {
      const extracted = buildFromLineIds(ref);
      if (!extracted) throw INVALID_RESULT_ERROR();
      bullets.push({ id, text: extracted, sourceLineIds: [...ref] });
      return;
    }
    if (typeof ref === 'string') {
      const text = sanitizeString(ref);
      if (!text) throw INVALID_RESULT_ERROR();
      bullets.push({ id, text, sourceLineIds: [] });
      return;
    }
    if (isPlainObject(ref)) {
      if (Array.isArray(ref.sourceLineIds)) {
        const extracted = buildFromLineIds(ref.sourceLineIds);
        if (!extracted) throw INVALID_RESULT_ERROR();
        bullets.push({ id, text: extracted, sourceLineIds: [...ref.sourceLineIds] });
        return;
      }
      const text = sanitizeString(ref.text);
      if (!text) throw INVALID_RESULT_ERROR();
      bullets.push({ id, text, sourceLineIds: [] });
      return;
    }
    throw INVALID_RESULT_ERROR();
  });

  function buildFromLineIds(lineIds) {
    assertBulletLineAllowed({ lineIds, lines, lineSections, usedLines });
    const text = assembleText(lines, lineIds, { stripListPrefix: true });
    if (!text) throw INVALID_RESULT_ERROR('bullet_text_empty');
    lineIds.forEach((lineId) => usedLines.add(lineId));
    return text;
  }

  return bullets;
}

function buildEntryList(rawEntries, {
  prefix,
  lines,
  lineSections,
  usedLines,
}) {
  if (rawEntries == null) return [];
  if (!Array.isArray(rawEntries)) throw INVALID_RESULT_ERROR();

  return rawEntries
    .map((raw, entryIndex) => {
      if (!isPlainObject(raw)) throw INVALID_RESULT_ERROR();

      const bullets = buildBullets(raw, {
        prefix,
        entryIndex,
        lines,
        lineSections,
        usedLines,
      });

      let description = '';
      const descriptionLineIds = descriptionLineIdsOf(raw);
      if (bullets.length) {
        // bullets 是权威来源，description 只做旧消费者的完整正文兼容。
        description = bullets.map((bullet) => bullet.text).join('\n');
      } else if (descriptionLineIds) {
        // description 只服务于旧消费者，属于展示性字段：忽略越界/跨板块行号，
        // 不让模型的小偏差导致整份简历解析失败。
        const acceptedDescriptionIds = [...new Set(descriptionLineIds)].filter((lineId) => {
          if (!Number.isInteger(lineId) || lineId < 1 || lineId > lines.length) return false;
          const section = lineSections[lineId - 1];
          if (section?.isHeading) return false;
          return !section || BULLET_SECTIONS.has(section.key);
        });
        description = acceptedDescriptionIds.length
          ? assembleText(lines, acceptedDescriptionIds, { stripListPrefix: true })
          : sanitizeString(raw.description);
      } else {
        description = sanitizeString(raw.description);
      }
      if (!bullets.length && !description) return null;

      const common = {
        period: sanitizeString(raw.period),
        description,
        highlights: sanitizeStringArray(raw.highlights),
        bullets,
      };
      // 工作经历和项目经历共用 bullets，但元数据字段保持各自契约。
      if (prefix === 'proj') {
        return {
          name: sanitizeString(raw.name),
          role: sanitizeString(raw.role),
          ...common,
        };
      }
      return {
        company: sanitizeString(raw.company),
        position: sanitizeString(raw.position),
        ...common,
      };
    })
    .filter(Boolean);
}

function buildSummary(raw, { lines, headings, lineSections, usedLines }) {
  const summaryLineIds = raw.summaryLineIds;
  if (Array.isArray(summaryLineIds) && summaryLineIds.length) {
    const hasSummaryHeading = headings.some((heading) => heading.key === 'summary');
    const lineIsAllowed = (lineId) => {
      if (!Number.isInteger(lineId) || lineId < 1 || lineId > lines.length) return false;
      const section = lineSections[lineId - 1];
      if (section?.isHeading) return false;
      if (hasSummaryHeading) return section?.key === 'summary';
      // 没有识别到个人评价标题时，允许模型把上一段经历下方的“个人优势/自我描述”等
      // 标题词库未覆盖的内容归为个人评价；教育/技能/证书/其他内容仍不能算个人评价。
      return !section || ['summary', 'experience', 'projects'].includes(section.key);
    };

    let accepted = summaryLineIds.filter(lineIsAllowed);
    // 有明确标题时只接受该板块内的行，否则回退到标题范围；标题范围本身也会被保留。
    if (hasSummaryHeading && accepted.length !== summaryLineIds.length) accepted = [];
    if (accepted.length) {
      const text = assembleText(lines, accepted);
      // 模型认定为个人评价的行不能再被经历 bullet 占用。
      accepted.forEach((lineId) => usedLines.add(lineId));
      if (text) return text;
    } else if (summaryLineIds.length) {
      console.warn('[简历解析] 忽略无效的个人评价行号引用', {
        referenced: summaryLineIds.length,
      });
    }
  }

  const direct = sanitizeString(raw.summary);
  if (direct) return direct;

  // 模型漏归类的个人评价板块：按标题边界原样保留，保证独立展示。
  const ranges = headingRanges(headings, lines.length)
    .filter((range) => range.key === 'summary')
    .map((range) => sliceText(lines, range.startIndex + 1, range.endIndex + 1))
    .filter(Boolean);
  return ranges.join('\n');
}

function buildOtherSections(raw, { lines, headings }) {
  const sections = [];
  const coveredLines = new Set();

  if (raw.otherSections != null) {
    if (!Array.isArray(raw.otherSections)) throw INVALID_RESULT_ERROR();
    for (const item of raw.otherSections) {
      if (!isPlainObject(item)) throw INVALID_RESULT_ERROR();
      const title = sanitizeString(item.title);
      if (!title) throw INVALID_RESULT_ERROR();

      let content = '';
      if (Array.isArray(item.lineIds)) {
        // 其他内容仅用于展示；忽略越界行号，避免小偏差让整份解析失败。
        const acceptedLineIds = [...new Set(item.lineIds)].filter(
          (lineId) => Number.isInteger(lineId) && lineId >= 1 && lineId <= lines.length,
        );
        content = acceptedLineIds.length ? assembleText(lines, acceptedLineIds) : '';
        acceptedLineIds.forEach((lineId) => coveredLines.add(lineId));
      } else if (item.lineIds == null) {
        content = sanitizeString(item.content);
      }
      if (content) sections.push({ title, content });
    }
  }

  // 模型漏掉但通过常见标题识别出的其他板块：完整保留，不归入经历。
  const declaredTitles = new Set(sections.map((item) => item.title.toLowerCase()));
  for (const range of headingRanges(headings, lines.length)) {
    if (range.key !== 'other' || declaredTitles.has(range.title.toLowerCase())) continue;
    const lineIds = [];
    for (let lineId = range.startIndex + 1; lineId <= range.endIndex + 1; lineId += 1) {
      lineIds.push(lineId);
    }
    if (lineIds.some((lineId) => coveredLines.has(lineId))) continue;
    const content = sliceText(lines, range.startIndex + 1, range.endIndex + 1);
    if (content) sections.push({ title: range.title, content });
  }

  return sections;
}

/**
 * 简历解析服务 - 一次整篇分类调用，规则预处理 + 程序校验。
 */
class ResumeParser {
  /**
   * @param {string} rawText - 原始简历文本（会被规范化）
   * @param {Object} [options]
   * @param {Object} [options.diagnostics] - DeepSeek 请求级诊断回调
   * @returns {Promise<Object>} 结构化解析结果
   */
  async parse(rawText, options = {}) {
    const text = normalizeResumeText(rawText);
    if (!text.trim()) {
      throw publicError('RESUME_TEXT_EMPTY', '简历文本不能为空', { status: 400 });
    }

    const lines = splitLines(text);
    const headings = detectHeadings(lines);
    const lineSections = buildLineSections(lines, headings);

    const prompt = RESUME_PARSE_PROMPT(numberLines(lines));
    // 推理模型的 reasoning_tokens 也计入 max_tokens；默认 4096 会在部分简历上被推理耗尽，
    // 导致 content 为空或 JSON 被截断（实测 16384 可完整返回）。
    // rejectTruncated：即使截断后的内容恰好是合法 JSON，也不能作为完整结果使用。
    // thinking：简历解析显式关闭思考；DeepSeek 服务按配置决定是否发送该参数。
    const parsed = await deepseekService.chatJSON(prompt, {
      maxTokens: 16384,
      rejectTruncated: true,
      thinking: { type: 'disabled' },
      diagnostics: options.diagnostics,
    });

    if (!isPlainObject(parsed)) throw EMPTY_RESULT_ERROR();

    const personalInfo = sanitizePersonalInfo(parsed.personalInfo);
    const usedLines = new Set();

    const summary = buildSummary(parsed, { lines, headings, lineSections, usedLines });
    const experience = buildEntryList(parsed.experience, {
      prefix: 'exp',
      lines,
      lineSections,
      usedLines,
    });
    const projects = buildEntryList(parsed.projects, {
      prefix: 'proj',
      lines,
      lineSections,
      usedLines,
    });
    const education = sanitizeEducation(parsed.education);
    const skills = sanitizeStringArray(parsed.skills);
    const certifications = sanitizeStringArray(parsed.certifications);
    const otherSections = buildOtherSections(parsed, { lines, headings });

    const hasPersonalInfo = ['name', 'phone', 'email']
      .some((key) => personalInfo[key].length > 0);
    const hasContent = hasPersonalInfo
      || education.length > 0
      || experience.length > 0
      || projects.length > 0
      || skills.length > 0
      || certifications.length > 0
      || Boolean(summary)
      || otherSections.length > 0;

    if (!hasContent) throw EMPTY_RESULT_ERROR();

    return {
      personalInfo,
      education,
      summary,
      experience,
      projects,
      skills,
      certifications,
      otherSections,
    };
  }
}

const resumeParser = new ResumeParser();
resumeParser.parserVersion = PARSER_VERSION;
resumeParser.ResumeParser = ResumeParser;
resumeParser.normalizeResumeText = normalizeResumeText;

module.exports = resumeParser;
