const test = require('node:test');
const assert = require('node:assert/strict');

const Resume = require('../models/Resume');
const resumeParser = require('../services/resumeParser');
const fileParser = require('../services/fileParser');
const controller = require('../controllers/resumeController');
const { publicError } = require('../utils/appError');

function createRes(requestId = 'resume_test_123') {
  return {
    locals: { requestId },
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

function createReq({
  originalname = 'resume.txt',
  buffer = Buffer.from('张三\n前端开发工程师', 'utf8'),
  requestId = 'resume_test_123',
} = {}) {
  return {
    file: { originalname, buffer, size: buffer.length },
    userId: 'test-user',
    requestId,
  };
}

test('empty TXT returns 400 with a clear code and requestId', async () => {
  const res = createRes();
  await controller.upload(createReq({ buffer: Buffer.alloc(0) }), res);

  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error.code, 'RESUME_TEXT_EMPTY');
  assert.equal(res.body.error.requestId, 'resume_test_123');
});

test('.doc is rejected as an unsupported format', async () => {
  const res = createRes();
  await controller.upload(createReq({ originalname: 'resume.doc' }), res);

  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error.code, 'RESUME_FILE_TYPE_UNSUPPORTED');
  assert.equal(res.body.error.requestId, 'resume_test_123');
});

test('text endpoint rejects whitespace-only input with 400', async () => {
  const res = createRes();
  await controller.create({ body: { rawText: '   ' }, userId: 'test-user' }, res);

  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error.code, 'RESUME_TEXT_REQUIRED');
});

test('text endpoint maps AI failure to a retryable 503', async (t) => {
  const originalParse = resumeParser.parse;
  resumeParser.parse = async () => {
    throw new Error('AI 返回结果解析失败，请重试');
  };
  t.after(() => {
    resumeParser.parse = originalParse;
  });

  const res = createRes();
  await controller.create({ body: { rawText: '张三 前端开发工程师' }, userId: 'test-user' }, res);

  assert.equal(res.statusCode, 503);
  assert.equal(res.body.error.code, 'RESUME_AI_UNAVAILABLE');
  assert.equal(res.body.error.retryable, true);
});

test('text endpoint still returns 201 on a valid parse', async (t) => {
  const originalParse = resumeParser.parse;
  const originalSave = Resume.prototype.save;
  let saveCalls = 0;

  resumeParser.parse = async () => ({
    personalInfo: { name: '张三' },
    education: [],
    experience: [],
    projects: [],
    skills: ['Vue'],
    certifications: [],
  });
  Resume.prototype.save = async function saveStub() {
    saveCalls += 1;
    return this;
  };
  t.after(() => {
    resumeParser.parse = originalParse;
    Resume.prototype.save = originalSave;
  });

  const res = createRes();
  await controller.create({ body: { rawText: '张三 前端开发工程师' }, userId: 'test-user' }, res);

  assert.equal(res.statusCode, 201);
  assert.ok(res.body.id);
  assert.equal(saveCalls, 1);
  assert.equal(res.body.parsed.personalInfo.name, '张三');
});

test('AI failure is a retryable 503, not a generic 500', async (t) => {
  const originalParse = resumeParser.parse;
  resumeParser.parse = async () => {
    throw new Error('AI 返回结果解析失败，请重试');
  };
  t.after(() => {
    resumeParser.parse = originalParse;
  });

  const res = createRes();
  await controller.upload(createReq(), res);

  assert.equal(res.statusCode, 503);
  assert.equal(res.body.error.code, 'RESUME_AI_UNAVAILABLE');
  assert.equal(res.body.error.retryable, true);
  assert.equal(res.body.error.requestId, 'resume_test_123');
});

test('an unexpected parser failure remains a 500', async (t) => {
  const originalExtract = fileParser.extractText;
  fileParser.extractText = async () => {
    throw new Error('unexpected parser crash');
  };
  t.after(() => {
    fileParser.extractText = originalExtract;
  });

  const res = createRes();
  await controller.upload(createReq(), res);

  assert.equal(res.statusCode, 500);
  assert.equal(res.body.error.code, 'INTERNAL_ERROR');
  assert.equal(res.body.error.requestId, 'resume_test_123');
});

test('upload preserves an AppError from the resume parser', async (t) => {
  const originalParse = resumeParser.parse;
  resumeParser.parse = async () => {
    throw publicError('RESUME_AI_EMPTY_RESULT', '未能从简历中识别出有效内容，请检查文件或稍后重试', {
      status: 503,
      retryable: true,
    });
  };
  t.after(() => {
    resumeParser.parse = originalParse;
  });

  const res = createRes();
  await controller.upload(createReq(), res);

  assert.equal(res.statusCode, 503);
  assert.equal(res.body.error.code, 'RESUME_AI_EMPTY_RESULT');
  assert.equal(res.body.error.requestId, 'resume_test_123');
});

test('text endpoint persists normalized rawText, parserVersion and new sections', async (t) => {
  const originalParse = resumeParser.parse;
  const originalSave = Resume.prototype.save;
  const originalLog = console.log;
  const logs = [];
  let saved = null;

  resumeParser.parse = async () => ({
    personalInfo: {},
    education: [],
    summary: '认真负责',
    experience: [{
      company: '示例公司',
      position: '实习生',
      description: '负责需求整理',
      bullets: [{ id: 'exp-1-b1', text: '负责需求整理', sourceLineIds: [2] }],
    }],
    projects: [],
    skills: [],
    certifications: [],
    otherSections: [{ title: '校园经历', content: '组织校园活动' }],
  });
  Resume.prototype.save = async function saveStub() {
    saved = this;
    return this;
  };
  console.log = (...args) => { logs.push(args); };
  t.after(() => {
    resumeParser.parse = originalParse;
    Resume.prototype.save = originalSave;
    console.log = originalLog;
  });

  const res = createRes();
  await controller.create({
    body: { rawText: '工作经历\r\n• 负责需求整理\r\n校园经历\r\n组织校园活动' },
    userId: 'u1',
    requestId: 'resume_test_123',
  }, res);

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.parserVersion, 'resume-basic-v1');
  assert.equal(res.body.rawText, '工作经历\n• 负责需求整理\n校园经历\n组织校园活动');
  assert.equal(res.body.parsed.summary, '认真负责');
  assert.equal(res.body.requestId, 'resume_test_123');

  assert.ok(saved);
  assert.equal(saved.parserVersion, 'resume-basic-v1');
  assert.equal(saved.rawText, res.body.rawText);
  assert.equal(saved.parsed.experience[0].bullets[0].text, '负责需求整理');
  assert.deepEqual(
    saved.parsed.otherSections.map((section) => ({ title: section.title, content: section.content })),
    [{ title: '校园经历', content: '组织校园活动' }],
  );

  const statsLine = logs.find((args) => args[0] === '[简历解析]'
    && String(args[1]).includes('"stage":"completed"'));
  assert.ok(statsLine, 'a completion timing line is logged');
  const stats = JSON.parse(statsLine[1]);
  assert.equal(stats.requestId, 'resume_test_123');
  assert.equal(stats.parserVersion, 'resume-basic-v1');
  assert.equal(stats.textLength, res.body.rawText.length);
  assert.equal(stats.status, 'success');
  assert.equal(stats.rawText, undefined);
  assert.equal(stats.parsed, undefined);
});

const SCRAMBLED_PDF_TEXT = [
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
].join('\n');

const NORMAL_PDF_TEXT = [
  '张三',
  '电话：13800000000',
  '邮箱：zhangsan@example.com',
  '教育背景',
  '示例大学 本科 2019-2023',
  '工作经历',
  '示例公司 实习生 2023.07-2024.05',
  '• 整理需求文档。',
].join('\n');

function stubParsedResume() {
  return {
    personalInfo: { name: '张三', phone: '', email: '' },
    education: [],
    summary: '',
    experience: [],
    projects: [],
    skills: [],
    certifications: [],
    otherSections: [],
  };
}

test('a scrambled PDF is blocked before AI and can be forced explicitly', async (t) => {
  const originalExtract = fileParser.extractText;
  const originalParse = resumeParser.parse;
  const originalSave = Resume.prototype.save;
  let parseCalls = 0;
  let saveCalls = 0;

  fileParser.extractText = async () => SCRAMBLED_PDF_TEXT;
  resumeParser.parse = async () => {
    parseCalls += 1;
    return stubParsedResume();
  };
  Resume.prototype.save = async function saveStub() {
    saveCalls += 1;
    return this;
  };
  t.after(() => {
    fileParser.extractText = originalExtract;
    resumeParser.parse = originalParse;
    Resume.prototype.save = originalSave;
  });

  const blocked = createRes();
  await controller.upload({
    ...createReq({ originalname: 'resume.pdf' }),
    query: {},
  }, blocked);

  assert.equal(blocked.statusCode, 422);
  assert.equal(blocked.body.error.code, 'RESUME_LAYOUT_DISORDERED');
  assert.equal(blocked.body.error.canForce, true);
  assert.deepEqual(blocked.body.error.signals, [
    'content_before_first_heading',
    'adjacent_headings',
    'personal_info_after_first_heading',
  ]);
  assert.equal(blocked.body.error.requestId, 'resume_test_123');
  assert.equal(parseCalls, 0);
  assert.equal(saveCalls, 0);

  const forced = createRes();
  await controller.upload({
    ...createReq({ originalname: 'resume.pdf' }),
    query: { force: '1' },
  }, forced);

  assert.equal(forced.statusCode, 201);
  assert.deepEqual(forced.body.layoutWarning, {
    signals: [
      'content_before_first_heading',
      'adjacent_headings',
      'personal_info_after_first_heading',
    ],
  });
  assert.equal(parseCalls, 1);
  assert.equal(saveCalls, 1);
});

test('a normal PDF is parsed without a layout warning', async (t) => {
  const originalExtract = fileParser.extractText;
  const originalParse = resumeParser.parse;
  const originalSave = Resume.prototype.save;

  fileParser.extractText = async () => NORMAL_PDF_TEXT;
  resumeParser.parse = async () => stubParsedResume();
  Resume.prototype.save = async function saveStub() {
    return this;
  };
  t.after(() => {
    fileParser.extractText = originalExtract;
    resumeParser.parse = originalParse;
    Resume.prototype.save = originalSave;
  });

  const res = createRes();
  await controller.upload(createReq({ originalname: 'resume.pdf' }), res);

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.layoutWarning, undefined);
});

test('the same scrambled order in a DOCX is not layout-checked', async (t) => {
  const originalExtract = fileParser.extractText;
  const originalParse = resumeParser.parse;
  const originalSave = Resume.prototype.save;

  fileParser.extractText = async () => SCRAMBLED_PDF_TEXT;
  resumeParser.parse = async () => stubParsedResume();
  Resume.prototype.save = async function saveStub() {
    return this;
  };
  t.after(() => {
    fileParser.extractText = originalExtract;
    resumeParser.parse = originalParse;
    Resume.prototype.save = originalSave;
  });

  const res = createRes();
  await controller.upload(createReq({ originalname: 'resume.docx' }), res);

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.layoutWarning, undefined);
});

test('successful upload returns 201 and requestId without touching the database', async (t) => {
  const originalSave = Resume.prototype.save;
  const originalParse = resumeParser.parse;
  let saveCalls = 0;

  Resume.prototype.save = async function saveStub() {
    saveCalls += 1;
    return this;
  };
  resumeParser.parse = async () => ({
    personalInfo: {},
    education: [],
    experience: [],
    projects: [],
    skills: [],
    certifications: [],
  });

  t.after(() => {
    Resume.prototype.save = originalSave;
    resumeParser.parse = originalParse;
  });

  const res = createRes();
  await controller.upload(createReq(), res);

  assert.equal(res.statusCode, 201);
  assert.ok(res.body.id);
  assert.equal(saveCalls, 1);
  assert.equal(res.body.requestId, 'resume_test_123');
  assert.deepEqual(res.body.parsed.education, []);
});
