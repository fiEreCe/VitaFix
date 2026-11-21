/**
 * 简历文本规范化、标题边界识别与 bullet 组装。
 *
 * 这里只放纯函数，不调用 AI、不访问数据库，方便单独测试和复用。
 * rawText 的换行会保留；行号从 1 开始，与保存的 rawText 一一对应。
 */

const PAGE_MARKER_RE = /--\s*\d+\s*of\s*\d+\s*--/g;
// 中日韩文字、中文标点和全角符号：续行拼接时这些字符之间不需要空格。
const CJK_RE = /[　-〿㐀-鿿＀-￯]/;
const HEADING_MAX_LENGTH = 24;
// 明确的列表标记。日期和正文中的连字符不在这里处理（要求连字符后必须有空白）。
//  等为部分 PDF/Word 提取出的 Wingdings 圆点。
const BULLET_PREFIX_RE = /^\s*(?:[•●▪▫◦‣∙·*+]\s*|[-–—]\s+|\d{1,3}\s*[.、)]\s*|[(（]\s*\d{1,3}\s*[)）]\s*|[一二三四五六七八九十]{1,3}\s*[、.]\s*)/;
// PDF 文本层有时把符号映射为 NUL 或其他控制字符，不能写进用户正文。
const CONTROL_CHAR_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const DATE_RANGE_RE = /(?:19|20)\d{2}\s*[./年-]\s*\d{1,2}(?:\s*(?:--|—|–|~|至)\s*(?:(?:19|20)\d{2}\s*[./年-]\s*)?\d{1,2})?/;
const CONTACT_LINE_RE = /(电话|手机|邮箱|e-?mail|@|微信|求职意向)/i;

const SECTION_ALIASES = {
  education: [
    '教育背景', '教育经历', '教育', '学历背景', '学历', '教育信息',
    'Education', 'Educational Background', 'Academic Background',
  ],
  experience: [
    '工作经历', '实习经历', '工作经验', '实习经验', '工作履历', '职业经历',
    'Experience', 'Work Experience', 'Professional Experience', 'Employment History', 'Employment',
  ],
  projects: [
    '项目经历', '项目经验', '项目',
    'Projects', 'Project Experience', 'Project',
  ],
  summary: [
    '个人评价', '自我评价', '个人总结', '自我总结', '个人简介', '自我介绍', '职业概述', '职业总结', '关于我',
    '综合评价', '个人优势', '自我描述', '个人亮点',
    'Summary', 'Profile', 'About Me', 'Professional Summary', 'Self Evaluation', 'Self-Introduction',
  ],
  skills: [
    '专业技能', '技能特长', '技能', '技术栈', '专业能力', '核心技能', '个人技能',
    '技能清单', '技能专长', '个人能力', '专业特长',
    'Skills', 'Technical Skills', 'Core Skills', 'Core Competencies', 'Competencies',
  ],
  personal: [
    '个人信息', '个人资料', '基本信息', '联系方式', '联系信息',
    'Personal Information', 'Contact', 'Contact Information',
  ],
  certifications: [
    '证书', '资格证书', '语言能力', '语言技能', '证书与语言', '荣誉奖项', '获奖情况', '奖项荣誉', '所获荣誉',
    'Certifications', 'Certificates', 'Certification', 'Awards', 'Honors', 'Languages', 'Language Skills',
    'Awards & Honors',
  ],
  other: [
    '校园经历', '校园活动', '在校经历', '社团经历', '竞赛经历', '竞赛', '比赛经历',
    '兴趣爱好', '兴趣特长', '爱好', '志愿者经历', '志愿活动', '社会实践', '实践活动',
    '培训经历', '研究成果', '论文发表', '发表论文', '作品集',
    'Publications', 'Volunteer Experience', 'Volunteer', 'Hobbies', 'Interests', 'Activities',
    'Campus Experience', 'Leadership', 'Extracurricular Activities',
  ],
};

function normalizeHeadingKey(value) {
  return String(value || '')
    .replace(/[\s　]+/g, ' ')
    .trim()
    .replace(/[:：]+$/g, '')
    .trim()
    .toLowerCase();
}

const ALIAS_TO_KEY = new Map();
for (const [key, aliases] of Object.entries(SECTION_ALIASES)) {
  for (const alias of aliases) ALIAS_TO_KEY.set(normalizeHeadingKey(alias), key);
}

/**
 * 统一换行符、清理 PDF 分页标记，保留正文换行/列表符号/必要缩进。
 * 连续的 3 个以上空行压缩为 2 个，避免分页标记留下大片空白。
 */
function normalizeResumeText(value) {
  if (typeof value !== 'string') return '';
  const unified = value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u000b\u000c]/g, '\n')
    .replace(CONTROL_CHAR_RE, '')
    .replace(PAGE_MARKER_RE, '');
  const lines = unified.split('\n').map((line) => line.replace(/[ \t]+$/g, ''));

  const output = [];
  let blankRun = 0;
  for (const line of lines) {
    if (!line.trim()) {
      blankRun += 1;
      if (blankRun > 2) continue;
      output.push('');
      continue;
    }
    blankRun = 0;
    output.push(line);
  }

  while (output.length && !output[0].trim()) output.shift();
  while (output.length && !output[output.length - 1].trim()) output.pop();
  return output.join('\n');
}

/** 按换行拆行。规范化后的全文已经保证行号稳定。 */
function splitLines(text) {
  if (typeof text !== 'string' || !text) return [];
  return text.split('\n');
}

/** 提供带行号的文本给模型：`行号|原文`。行号只用于映射，不写入用户正文。 */
function numberLines(lines) {
  return lines.map((line, index) => `${index + 1}|${line}`).join('\n');
}

/**
 * 判断某一行是否是独立标题。只接受整行等于常见别名（允许两侧空格、末尾冒号），
 * 不因正文里出现关键词就切段。
 */
function headingKeyOf(line) {
  if (typeof line !== 'string') return null;
  const stripped = line.replace(/^\s*(?:[•●▪▫◦‣∙·*]\s*)/, '');
  const key = normalizeHeadingKey(stripped);
  if (!key || key.length > HEADING_MAX_LENGTH) return null;
  return ALIAS_TO_KEY.get(key) || null;
}

function headingTitleOf(line) {
  return String(line || '')
    .replace(/^\s*(?:[•●▪▫◦‣∙·*]\s*)/, '')
    .replace(/[\s　]+/g, ' ')
    .trim()
    .replace(/[:：]+$/g, '')
    .trim();
}

function detectHeadings(lines) {
  const headings = [];
  lines.forEach((line, index) => {
    const key = headingKeyOf(line);
    if (!key) return;
    headings.push({ index, lineNo: index + 1, key, title: headingTitleOf(line) });
  });
  return headings;
}

function isStructuredContentLine(line) {
  const text = String(line || '').trim();
  if (!text) return false;
  // 姓名/电话/邮箱等个人信息行不算“结构化正文”，避免正常简历误报。
  if (CONTACT_LINE_RE.test(text)) return false;
  if (/^https?:\/\//i.test(text)) return false;
  if (text.length >= 20) return true;
  if (DATE_RANGE_RE.test(text)) return true;
  return BULLET_PREFIX_RE.test(text);
}

/**
 * 判断 PDF 文本流是否明显脱离视觉阅读顺序。
 * 只返回信号名，不返回正文；没有标题时不做判断。
 */
function detectLayoutDisorder(lines, headings) {
  if (!Array.isArray(lines) || !lines.length || !Array.isArray(headings) || !headings.length) {
    return { suspicious: false, signals: [] };
  }

  const signals = [];
  const firstHeadingIndex = headings[0].index;

  // 1. 第一个标题之前已经有结构化正文（常见于内容流先输出正文、后输出标题）。
  const structuredBefore = lines
    .slice(0, firstHeadingIndex)
    .filter(isStructuredContentLine);
  if (structuredBefore.length >= 2) {
    signals.push('content_before_first_heading');
  }

  // 2. 两个标题之间完全没有正文，例如「项目经历」下一行就是「教育背景」。
  const hasAdjacentHeadings = headings.some((heading, index) => {
    const next = headings[index + 1];
    if (!next) return false;
    return lines.slice(heading.index + 1, next.index).every((line) => !line.trim());
  });
  if (hasAdjacentHeadings) {
    signals.push('adjacent_headings');
  }

  // 3. 第一个标题之后又出现联系方式，且不属于「个人信息」板块。
  for (let index = firstHeadingIndex + 1; index < lines.length; index += 1) {
    const text = lines[index].trim();
    if (!text || text.length > 80 || !CONTACT_LINE_RE.test(text)) continue;
    const nearestHeading = headings.filter((heading) => heading.index < index).at(-1);
    if (nearestHeading && nearestHeading.key === 'personal') continue;
    signals.push('personal_info_after_first_heading');
    break;
  }

  return { suspicious: signals.length >= 2, signals };
}

/**
 * 为每一行标注所属板块（0 基数组）。标题行本身标记为 isHeading。
 * 第一个标题之前的内容保持 null，由 AI 判断。
 */
function buildLineSections(lines, headings) {
  const sections = new Array(lines.length).fill(null);
  let headingIndex = 0;
  let current = null;
  for (let index = 0; index < lines.length; index += 1) {
    const heading = headings[headingIndex];
    if (heading && heading.index === index) {
      current = heading.key;
      sections[index] = { key: current, isHeading: true, title: heading.title };
      headingIndex += 1;
    } else if (current) {
      sections[index] = { key: current, isHeading: false, title: '' };
    }
  }
  return sections;
}

/** 每个标题到下一个标题之间的行范围（0 基，不含标题行）。 */
function headingRanges(headings, totalLines) {
  return headings.map((heading, index) => {
    const next = headings[index + 1];
    return {
      ...heading,
      startIndex: heading.index + 1,
      endIndex: (next ? next.index : totalLines) - 1,
    };
  });
}

function validLineIds(lineIds, totalLines) {
  return Array.isArray(lineIds)
    && lineIds.length > 0
    && lineIds.every((id) => Number.isInteger(id) && id >= 1 && id <= totalLines);
}

function stripBulletPrefix(line) {
  return String(line || '').replace(BULLET_PREFIX_RE, '').trimStart();
}

/**
 * 合并一条 bullet 的物理行。中文续行直接拼接，英文之间补空格；
 * 不做语义断句，只规范化空白。
 */
function joinFragments(parts) {
  let result = '';
  for (const raw of parts) {
    const part = String(raw || '').trim();
    if (!part) continue;
    if (!result) {
      result = part;
      continue;
    }
    const previous = result.slice(-1);
    const next = part.charAt(0);
    const needSpace = !(CJK_RE.test(previous) && CJK_RE.test(next));
    result += `${needSpace && !/\s$/.test(result) ? ' ' : ''}${part}`;
  }
  return result.replace(/[ \t　]+/g, ' ').trim();
}

/** 从 rawText 的行中组装文本；bullet 会去掉首行的列表前缀。 */
function assembleText(lines, lineIds, { stripListPrefix = false } = {}) {
  const parts = lineIds.map((id) => {
    const line = lines[id - 1];
    return typeof line === 'string' ? line : '';
  });
  if (!parts.length) return '';
  const first = stripListPrefix ? stripBulletPrefix(parts[0]) : parts[0].trim();
  return joinFragments([first, ...parts.slice(1)]);
}

/** 原样保留一个行范围（用于“其他内容”），保留换行。 */
function sliceText(lines, startLineNo, endLineNo) {
  if (startLineNo > endLineNo) return '';
  const slice = lines.slice(startLineNo - 1, endLineNo).map((line) => line.trimEnd());
  while (slice.length && !slice[0].trim()) slice.shift();
  while (slice.length && !slice[slice.length - 1].trim()) slice.pop();
  return slice.join('\n').trim();
}

module.exports = {
  SECTION_ALIASES,
  assembleText,
  buildLineSections,
  detectHeadings,
  detectLayoutDisorder,
  headingKeyOf,
  headingRanges,
  headingTitleOf,
  normalizeHeadingKey,
  normalizeResumeText,
  numberLines,
  sliceText,
  splitLines,
  stripBulletPrefix,
  validLineIds,
};
