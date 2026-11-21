const test = require('node:test');
const assert = require('node:assert/strict');

const {
  assembleText,
  buildLineSections,
  detectHeadings,
  detectLayoutDisorder,
  headingRanges,
  normalizeResumeText,
} = require('../services/resumeLayout');

test('normalization unifies newlines, strips page markers and preserves list lines', () => {
  const input = '张三\r\n\r\n-- 1 of 3 --\r\n• 参与用户访谈\r\n  续行内容\r\n\r\n\r\n\r\n个人评价';
  const text = normalizeResumeText(input);
  assert.equal(
    text,
    '张三\n\n\n• 参与用户访谈\n  续行内容\n\n\n个人评价',
  );
});

test('control characters from PDF text layers are removed', () => {
  const text = normalizeResumeText('工作经历\n\u0000 参与访谈\n• 整理记录\u0000');
  assert.equal(text, '工作经历\n 参与访谈\n• 整理记录');
});

test('headings must occupy the whole line and tolerate spaces and trailing colons', () => {
  const lines = [
    '  教育背景  ',
    '教育经历：',
    'Experience',
    '这里提到工作经历但不是标题',
    '个人评价：认真负责',
    'Summary',
  ];
  const headings = detectHeadings(lines);
  assert.deepEqual(
    headings.map((heading) => ({ lineNo: heading.lineNo, key: heading.key })),
    [
      { lineNo: 1, key: 'education' },
      { lineNo: 2, key: 'education' },
      { lineNo: 3, key: 'experience' },
      { lineNo: 6, key: 'summary' },
    ],
  );
});

test('line sections stop content at the next heading', () => {
  const lines = ['实习经历', '• 写需求文档', '个人评价', '认真负责'];
  const headings = detectHeadings(lines);
  const sections = buildLineSections(lines, headings);
  assert.equal(sections[0].isHeading, true);
  assert.equal(sections[1].key, 'experience');
  assert.equal(sections[2].isHeading, true);
  assert.equal(sections[3].key, 'summary');
});

test('heading ranges cover content between headings', () => {
  const lines = ['校园经历', '组织活动', '技能', 'SQL'];
  const headings = detectHeadings(lines);
  assert.deepEqual(
    headingRanges(headings, lines.length).map((range) => ({
      key: range.key,
      startIndex: range.startIndex,
      endIndex: range.endIndex,
    })),
    [
      { key: 'other', startIndex: 1, endIndex: 1 },
      { key: 'skills', startIndex: 3, endIndex: 3 },
    ],
  );
});

test('bullet assembly strips list markers and joins Chinese continuation without spaces', () => {
  const lines = ['• 参与用户访谈，整理需求清单。', '  输出访谈洞察。', '- 协助维护需求文档。'];
  assert.equal(
    assembleText(lines, [1, 2], { stripListPrefix: true }),
    '参与用户访谈，整理需求清单。输出访谈洞察。',
  );
  assert.equal(assembleText(lines, [3], { stripListPrefix: true }), '协助维护需求文档。');
});

const SCRAMBLED_LINES = [
  '2026.02 -- 2026.04',
  '小黑盒项目内容第一行，长度足够触发结构化判断。',
  '小黑盒项目内容第二行，长度足够触发结构化判断。',
  '项目经历',
  '教育背景',
  '示例大学 本科 2024.09 -- 2028.06',
  '实习经历',
  '示例公司 产品实习生 2026.05 -- 2026.08',
  '• 整理需求文档。',
  '个人技能',
  '张三',
  '手机号码：13800000000',
];

test('detects a scrambled PDF layout with all three signals', () => {
  const headings = detectHeadings(SCRAMBLED_LINES);
  assert.deepEqual(detectLayoutDisorder(SCRAMBLED_LINES, headings), {
    suspicious: true,
    signals: [
      'content_before_first_heading',
      'adjacent_headings',
      'personal_info_after_first_heading',
    ],
  });
});

test('does not flag a normal single-column resume', () => {
  const lines = [
    '张三',
    '电话：13800000000',
    '邮箱：zhangsan@example.com',
    '教育背景',
    '示例大学 本科 2019-2023',
    '工作经历',
    '示例公司 实习生 2023.07-2024.05',
    '• 整理需求文档。',
  ];
  const headings = detectHeadings(lines);
  assert.deepEqual(detectLayoutDisorder(lines, headings), {
    suspicious: false,
    signals: [],
  });
});

test('does not flag contact details under a personal information heading', () => {
  const lines = [
    '个人信息',
    '电话：13800000000',
    '邮箱：zhangsan@example.com',
    '教育背景',
    '示例大学 本科',
  ];
  const headings = detectHeadings(lines);
  assert.deepEqual(detectLayoutDisorder(lines, headings), {
    suspicious: false,
    signals: [],
  });
});

test('does not flag text without headings', () => {
  assert.deepEqual(detectLayoutDisorder(['张三', '电话：13800000000'], []), {
    suspicious: false,
    signals: [],
  });
});

test('recognizes personal information and expanded summary/skills headings', () => {
  const headings = detectHeadings(['个人技能', '综合评价', '个人信息', '个人优势']);
  assert.deepEqual(
    headings.map((heading) => heading.key),
    ['skills', 'summary', 'personal', 'summary'],
  );
});

test('a single signal is not enough to mark a layout as suspicious', () => {
  const lines = ['个人信息', '', '教育背景'];
  const headings = detectHeadings(lines);
  assert.deepEqual(detectLayoutDisorder(lines, headings), {
    suspicious: false,
    signals: ['adjacent_headings'],
  });
});
