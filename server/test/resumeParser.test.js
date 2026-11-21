const test = require('node:test');
const assert = require('node:assert/strict');

const deepseekService = require('../services/deepseekService');
const resumeParser = require('../services/resumeParser');
const { AppError } = require('../utils/appError');

function stubChatJSON(t, result) {
  const originalChatJSON = deepseekService.chatJSON;
  const captured = {};
  deepseekService.chatJSON = async (prompt, options) => {
    captured.prompt = prompt;
    captured.options = options;
    return typeof result === 'function' ? result(prompt) : result;
  };
  t.after(() => {
    deepseekService.chatJSON = originalChatJSON;
  });
  return captured;
}

test('passes the truncation guard, token limit and non-thinking switch to chatJSON', async (t) => {
  const captured = stubChatJSON(t, { personalInfo: { name: '张三' } });

  const parsed = await resumeParser.parse('张三 前端开发工程师');

  assert.deepEqual(captured.options, {
    maxTokens: 16384,
    rejectTruncated: true,
    thinking: { type: 'disabled' },
    diagnostics: undefined,
  });
  assert.equal(parsed.personalInfo.name, '张三');
  assert.deepEqual(parsed.education, []);
  assert.deepEqual(parsed.experience, []);
  assert.equal(parsed.summary, '');
  assert.deepEqual(parsed.otherSections, []);
});

test('numbered prompt carries line numbers without writing them into raw text', async (t) => {
  const captured = stubChatJSON(t, { personalInfo: { name: '张三' } });
  await resumeParser.parse('张三\n前端开发工程师');
  assert.match(captured.prompt, /1\|张三/);
  assert.match(captured.prompt, /2\|前端开发工程师/);
});

test('assembles multi-line bullets from line references and keeps summary separate', async (t) => {
  const rawText = [
    '张三',
    '教育背景',
    'XX大学 · 计算机 本科 2019-2023',
    '实习经历',
    '示例公司 · 产品实习生',
    '2025.06-2025.09',
    '• 参与用户访谈，整理需求清单。',
    '  输出访谈洞察。',
    '• 协助维护需求文档。',
    '个人评价',
    '认真负责，善于沟通。',
    '技能',
    'SQL、Excel',
  ].join('\n');

  stubChatJSON(t, {
    personalInfo: { name: '张三' },
    education: [{ school: 'XX大学', major: '计算机', degree: '本科', period: '2019-2023' }],
    summaryLineIds: [11],
    experience: [{
      company: '示例公司',
      position: '产品实习生',
      period: '2025.06-2025.09',
      bulletLineIds: [[7, 8], [9]],
      descriptionLineIds: [7, 8, 9],
    }],
    skills: ['SQL', 'Excel'],
  });

  const parsed = await resumeParser.parse(rawText);
  const [experience] = parsed.experience;

  assert.equal(parsed.summary, '认真负责，善于沟通。');
  assert.equal(experience.bullets.length, 2);
  assert.deepEqual(
    experience.bullets.map((bullet) => bullet.id),
    ['exp-1-b1', 'exp-1-b2'],
  );
  assert.equal(experience.bullets[0].text, '参与用户访谈，整理需求清单。输出访谈洞察。');
  assert.deepEqual(experience.bullets[0].sourceLineIds, [7, 8]);
  assert.equal(experience.bullets[1].text, '协助维护需求文档。');
  // bullets 是权威正文，description 只做旧消费者兼容。
  assert.equal(
    experience.description,
    '参与用户访谈，整理需求清单。输出访谈洞察。\n协助维护需求文档。',
  );
});

test('separate companies keep their own bullets, ids and context', async (t) => {
  const rawText = [
    '工作经历',
    'A公司 产品实习生',
    '• 参与用户访谈。',
    '• 整理需求清单。',
    'B公司 运营实习生',
    '• 维护活动排期。',
    '• 整理复盘记录。',
  ].join('\n');
  stubChatJSON(t, {
    experience: [
      { company: 'A公司', position: '产品实习生', bulletLineIds: [[3], [4]] },
      { company: 'B公司', position: '运营实习生', bulletLineIds: [[6], [7]] },
    ],
  });

  const parsed = await resumeParser.parse(rawText);

  assert.equal(parsed.experience.length, 2);
  assert.deepEqual(
    parsed.experience.map((item) => item.company),
    ['A公司', 'B公司'],
  );
  assert.deepEqual(
    parsed.experience[0].bullets.map((bullet) => bullet.text),
    ['参与用户访谈。', '整理需求清单。'],
  );
  assert.deepEqual(
    parsed.experience[1].bullets.map((bullet) => bullet.text),
    ['维护活动排期。', '整理复盘记录。'],
  );
  assert.deepEqual(
    parsed.experience.flatMap((item) => item.bullets.map((bullet) => bullet.id)),
    ['exp-1-b1', 'exp-1-b2', 'exp-2-b1', 'exp-2-b2'],
  );
});

test('a summary heading outside the alias list can still be separated from experience', async (t) => {
  const rawText = [
    '工作经历',
    '示例公司 实习生',
    '• 整理需求文档。',
    '个人陈述',
    '沟通能力强，能推进跨团队协作。',
  ].join('\n');
  stubChatJSON(t, {
    summaryLineIds: [5],
    experience: [{ company: '示例公司', position: '实习生', bulletLineIds: [[3]] }],
  });

  const parsed = await resumeParser.parse(rawText);

  assert.equal(parsed.summary, '沟通能力强，能推进跨团队协作。');
  assert.equal(parsed.experience[0].bullets.length, 1);
  assert.equal(parsed.experience[0].bullets[0].text, '整理需求文档。');
});

test('a wrong summary reference falls back to the detected summary section instead of failing', async (t) => {
  const rawText = [
    '工作经历',
    '• 整理需求文档。',
    '个人评价',
    '认真负责，善于沟通。',
  ].join('\n');
  stubChatJSON(t, {
    summaryLineIds: [2],
    experience: [{ company: '示例公司', bulletLineIds: [[2]] }],
  });

  const parsed = await resumeParser.parse(rawText);

  assert.equal(parsed.summary, '认真负责，善于沟通。');
  assert.equal(parsed.experience[0].bullets[0].text, '整理需求文档。');
});

test('a summary reference into another explicit section is ignored instead of failing', async (t) => {
  const rawText = ['工作经历', '• 整理需求文档。', '专业技能', 'SQL、Excel'].join('\n');
  stubChatJSON(t, {
    summaryLineIds: [4],
    experience: [{ company: '示例公司', bulletLineIds: [[2]] }],
    skills: ['SQL', 'Excel'],
  });

  const parsed = await resumeParser.parse(rawText);

  assert.equal(parsed.summary, '');
  assert.deepEqual(parsed.skills, ['SQL', 'Excel']);
  assert.equal(parsed.experience[0].bullets[0].text, '整理需求文档。');
});

test('personal summary lines can never become experience bullets', async (t) => {
  const rawText = ['实习经历', '• 参与用户访谈。', '个人评价', '认真负责。'].join('\n');
  stubChatJSON(t, {
    summaryLineIds: [4],
    experience: [{ company: 'A', bulletLineIds: [[2, 4]] }],
  });

  await assert.rejects(
    () => resumeParser.parse(rawText),
    (error) => error instanceof AppError
      && error.code === 'RESUME_PARSE_INVALID'
      && error.status === 503
      && error.retryable === true,
  );
});

test('the same source line cannot be used by two experiences', async (t) => {
  const rawText = ['工作经历', '• 参与用户访谈。', '实习经历', '• 协助维护文档。'].join('\n');
  stubChatJSON(t, {
    experience: [
      { company: 'A', bulletLineIds: [[2]] },
      { company: 'B', bulletLineIds: [[2]] },
    ],
  });

  await assert.rejects(
    () => resumeParser.parse(rawText),
    (error) => error instanceof AppError && error.code === 'RESUME_PARSE_INVALID',
  );
});

test('invalid line references fail the parse instead of being silently dropped', async (t) => {
  stubChatJSON(t, {
    experience: [{ company: 'A', bulletLineIds: [[999]] }],
  });

  await assert.rejects(
    () => resumeParser.parse('工作经历\n• 参与用户访谈。'),
    (error) => error instanceof AppError && error.code === 'RESUME_PARSE_INVALID',
  );
});

test('other sections are preserved verbatim and cannot become work bullets', async (t) => {
  const rawText = [
    '工作经历',
    '• 维护需求文档。',
    '校园经历',
    '担任学生会干事，组织校园活动。',
  ].join('\n');
  let aiResult = {
    experience: [{ company: 'A', bulletLineIds: [[2]] }],
  };
  stubChatJSON(t, () => aiResult);

  const parsed = await resumeParser.parse(rawText);
  assert.deepEqual(parsed.otherSections, [{
    title: '校园经历',
    content: '担任学生会干事，组织校园活动。',
  }]);

  aiResult = {
    experience: [{ company: 'A', bulletLineIds: [[4]] }],
  };
  await assert.rejects(
    () => resumeParser.parse(rawText),
    (error) => error instanceof AppError && error.code === 'RESUME_PARSE_INVALID',
  );
});

test('legacy description without bullets is retained as one fact-sized paragraph', async (t) => {
  stubChatJSON(t, {
    experience: [{
      company: '示例公司',
      position: '实习生',
      description: '负责需求整理、文档维护和用户反馈收集。',
    }],
  });

  const parsed = await resumeParser.parse('示例公司 实习生\n负责需求整理、文档维护和用户反馈收集。');
  assert.deepEqual(parsed.experience[0].bullets, []);
  assert.equal(parsed.experience[0].description, '负责需求整理、文档维护和用户反馈收集。');
});

test('empty AI result is rejected instead of being saved as an empty resume', async (t) => {
  stubChatJSON(t, {});

  await assert.rejects(
    () => resumeParser.parse('张三 前端开发工程师'),
    (error) => error instanceof AppError
      && error.code === 'RESUME_AI_EMPTY_RESULT'
      && error.status === 503
      && error.retryable === true,
  );
});

test('null or non-object AI result is rejected', async (t) => {
  stubChatJSON(t, null);

  await assert.rejects(
    () => resumeParser.parse('张三 前端开发工程师'),
    (error) => error instanceof AppError && error.code === 'RESUME_AI_EMPTY_RESULT',
  );
});

test('a partially populated but meaningful result is accepted', async (t) => {
  stubChatJSON(t, { skills: ['Vue', 'TypeScript'] });

  const parsed = await resumeParser.parse('张三 前端开发工程师');
  assert.deepEqual(parsed.skills, ['Vue', 'TypeScript']);
  assert.deepEqual(parsed.education, []);
});

test('empty text is a 400 client error', async () => {
  await assert.rejects(
    () => resumeParser.parse('   '),
    (error) => error instanceof AppError
      && error.code === 'RESUME_TEXT_EMPTY'
      && error.status === 400,
  );
});

test('parser version is exposed for persistence and snapshot reuse', () => {
  assert.equal(resumeParser.parserVersion, 'resume-basic-v1');
});
