# PDF 版面乱序检测与引导 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在上传 PDF 后、调用 AI 前检测明显的文本流乱序；命中时阻止错误结果落库并引导用户改用 DOCX/粘贴文本，用户强制尝试时用警告和勾选门禁保护后续流程。

**Architecture:** 在 `resumeLayout` 中增加纯函数检测器；控制器在 PDF 提取和规范化之后、AI 解析之前调用，命中且未带 `force=1` 时返回 422；前端在输入页展示引导卡，强制成功后要求勾选确认才能进入下一步。

**Tech Stack:** Node.js 18+/CommonJS、Express 5、node:test、Vue 3 + Vitest、Vant。

**Repository rule:** 本仓库默认不自动提交代码。计划中的 commit 步骤仅在用户明确要求提交后执行。

---

### Task 1: 版面乱序检测器

**Files:**
- Modify: `server/services/resumeLayout.js`
- Test: `server/test/resumeLayout.test.js`

- [ ] **Step 1: 写失败测试**

在 `server/test/resumeLayout.test.js` 顶部的解构中加入 `detectLayoutDisorder`：

```js
const {
  assembleText,
  buildLineSections,
  detectHeadings,
  detectLayoutDisorder,
  headingRanges,
  normalizeResumeText,
} = require('../services/resumeLayout');
```

在文件末尾追加：

```js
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
```

- [ ] **Step 2: 运行测试确认失败**

Run:

```bash
cd server && node --test test/resumeLayout.test.js
```

Expected: FAIL，`detectLayoutDisorder is not a function`，且展开标题的用例失败。

- [ ] **Step 3: 实现检测器与标题别名**

在 `server/services/resumeLayout.js` 的 `SECTION_ALIASES` 中增加 `personal` 并补充别名：

```js
  summary: [
    '个人评价', '自我评价', '个人总结', '自我总结', '个人简介', '自我介绍',
    '职业概述', '职业总结', '关于我', '综合评价', '个人优势', '自我描述', '个人亮点',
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
```

在 `CONTROL_CHAR_RE` 附近增加：

```js
const DATE_RANGE_RE = /(?:19|20)\d{2}\s*[./年-]\s*\d{1,2}(?:\s*(?:--|—|–|~|至)\s*(?:(?:19|20)\d{2}\s*[./年-]\s*)?\d{1,2})?/;
const CONTACT_LINE_RE = /(电话|手机|邮箱|e-?mail|@|微信|求职意向)/i;
```

在 `detectHeadings` 之后增加：

```js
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
```

把 `detectLayoutDisorder` 加入 `module.exports`：

```js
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
```

- [ ] **Step 4: 运行测试确认通过**

Run:

```bash
cd server && node --test test/resumeLayout.test.js
```

Expected: PASS，所有 `resumeLayout` 用例通过。

- [ ] **Step 5: 提交（仅在用户明确要求时执行）**

```bash
git add server/services/resumeLayout.js server/test/resumeLayout.test.js
git commit -m "feat: detect scrambled resume PDF layout"
```

---

### Task 2: 错误详情透出

**Files:**
- Modify: `server/utils/appError.js`
- Test: `server/test/appError.test.js`

- [ ] **Step 1: 写失败测试**

在 `server/test/appError.test.js` 末尾追加：

```js
const { publicError, sendError } = require('../utils/appError');

test('sendError exposes safe details without overriding core fields', () => {
  const res = {
    locals: {},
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

  sendError(res, publicError(
    'RESUME_LAYOUT_DISORDERED',
    '检测到 PDF 文字顺序可能错乱，建议上传 DOCX 或按阅读顺序粘贴文本',
    {
      status: 422,
      details: {
        canForce: true,
        signals: ['content_before_first_heading', 'adjacent_headings'],
        code: 'HACKED',
        message: '不应覆盖',
      },
    },
  ));

  assert.equal(res.statusCode, 422);
  assert.deepEqual(res.body.error, {
    code: 'RESUME_LAYOUT_DISORDERED',
    message: '检测到 PDF 文字顺序可能错乱，建议上传 DOCX 或按阅读顺序粘贴文本',
    retryable: false,
    canForce: true,
    signals: ['content_before_first_heading', 'adjacent_headings'],
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run:

```bash
cd server && node --test test/appError.test.js
```

Expected: FAIL，`canForce` 和 `signals` 不在响应中。

- [ ] **Step 3: 实现 details 透出**

修改 `server/utils/appError.js` 的构造函数：

```js
class AppError extends Error {
  constructor(code, message, {
    status = 400,
    retryable = false,
    expose = true,
    details = null,
  } = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    this.expose = expose;
    this.details = details;
  }
}
```

修改 `toErrorResponse`：

```js
function toErrorResponse(error) {
  const publicError = error instanceof AppError && error.expose
    ? error
    : typeof error?.message === 'string' && /^[A-Z][A-Z0-9_]+$/.test(error.message)
      ? errorFromCode(error.message)
      : new AppError('INTERNAL_ERROR', '服务暂时不可用，请稍后重试', {
        status: 500,
        retryable: true,
      });

  const body = {
    error: {
      code: publicError.code,
      message: publicError.message,
      retryable: publicError.retryable,
    },
  };

  if (publicError.details && typeof publicError.details === 'object' && !Array.isArray(publicError.details)) {
    for (const [key, value] of Object.entries(publicError.details)) {
      if (!['code', 'message', 'retryable', 'requestId'].includes(key)) {
        body.error[key] = value;
      }
    }
  }

  return { status: publicError.status, body };
}
```

- [ ] **Step 4: 运行测试确认通过**

Run:

```bash
cd server && node --test test/appError.test.js
```

Expected: PASS。

- [ ] **Step 5: 提交（仅在用户明确要求时执行）**

```bash
git add server/utils/appError.js server/test/appError.test.js
git commit -m "feat: allow safe error details in API responses"
```

---

### Task 3: 上传控制器拦截与强制尝试

**Files:**
- Modify: `server/controllers/resumeController.js`
- Test: `server/test/resumeUploadController.test.js`

- [ ] **Step 1: 写失败测试**

在 `server/test/resumeUploadController.test.js` 末尾追加：

```js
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
```

- [ ] **Step 2: 运行测试确认失败**

Run:

```bash
cd server && node --test test/resumeUploadController.test.js
```

Expected: FAIL，疑似 PDF 仍然返回 201 并调用 AI。

- [ ] **Step 3: 实现控制器拦截**

修改 `server/controllers/resumeController.js` 顶部导入：

```js
const {
  detectHeadings,
  detectLayoutDisorder,
  normalizeResumeText,
  splitLines,
} = require('../services/resumeLayout');
```

在 `exports.upload` 中，规范化文本并完成空文本检查之后、`stats.stage = 'parse'` 之前插入：

```js
    // 2.5 PDF 版面乱序检测：在调用 AI 前拦截明显错序的文本流
    const force = String(req.query?.force || '') === '1';
    let layout = { suspicious: false, signals: [] };
    if (ext === '.pdf') {
      stats.stage = 'layout_check';
      const lines = splitLines(rawText);
      layout = detectLayoutDisorder(lines, detectHeadings(lines));
      stats.layoutSignals = layout.signals;
      stats.layoutForced = force;
      if (layout.suspicious && !force) {
        stats.errorCode = 'RESUME_LAYOUT_DISORDERED';
        finishStats(stats, startedAt);
        return sendError(res, publicError(
          'RESUME_LAYOUT_DISORDERED',
          '检测到 PDF 文字顺序可能错乱，建议上传 DOCX 或按阅读顺序粘贴文本',
          {
            status: 422,
            details: {
              canForce: true,
              signals: layout.signals,
            },
          },
        ));
      }
    }
```

把成功响应改为先构造对象、再按情况附加警告：

```js
    const response = {
      id: resume._id,
      rawText,
      parsed,
      parserVersion: resumeParser.parserVersion,
      fileName: req.file.originalname,
      requestId,
    };
    if (layout.suspicious) {
      response.layoutWarning = { signals: layout.signals };
    }
    res.status(201).json(response);
```

- [ ] **Step 4: 运行测试确认通过**

Run:

```bash
cd server && node --test test/resumeUploadController.test.js
```

Expected: PASS。

- [ ] **Step 5: 提交（仅在用户明确要求时执行）**

```bash
git add server/controllers/resumeController.js server/test/resumeUploadController.test.js
git commit -m "feat: block and warn on scrambled resume PDFs"
```

---

### Task 4: 前端 API 客户端支持 force 与错误详情

**Files:**
- Modify: `web/src/api/index.js`
- Test: `web/test/api-error.test.mjs`

- [ ] **Step 1: 写失败测试**

在 `web/test/api-error.test.mjs` 末尾追加：

```js
test('keeps layout guard details on the error object', () => {
  const error = readError({
    error: {
      code: 'RESUME_LAYOUT_DISORDERED',
      message: '检测到 PDF 文字顺序可能错乱，建议上传 DOCX 或按阅读顺序粘贴文本',
      retryable: false,
      canForce: true,
      signals: ['content_before_first_heading', 'adjacent_headings'],
    },
  }, 422)

  assert.equal(error.code, 'RESUME_LAYOUT_DISORDERED')
  assert.equal(error.canForce, true)
  assert.deepEqual(error.signals, ['content_before_first_heading', 'adjacent_headings'])
})
```

- [ ] **Step 2: 运行测试确认失败**

Run:

```bash
cd web && node --test test/api-error.test.mjs
```

Expected: FAIL，`error.canForce` 为 `undefined`。

- [ ] **Step 3: 实现 API 客户端**

在 `web/src/api/index.js` 的 `readError` 中，设置完 `requestId` 后追加：

```js
  if (typeof value?.canForce === 'boolean') error.canForce = value.canForce
  if (Array.isArray(value?.signals)) error.signals = value.signals
```

修改 `upload` 函数签名：

```js
async function upload(url, formData, { force = false } = {}) {
  const query = force ? '?force=1' : ''
  const response = await fetch(`${BASE_URL}${url}${query}`, {
    method: 'POST',
    headers: { ...userIdHeader() },  // 上传也要带用户ID
    body: formData,
  })
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw readError(err, response.status)
  }
  return response.json()
}
```

修改 `resumeApi.upload`：

```js
  upload(file, options = {}) {
    const formData = new FormData()
    formData.append('file', file)
    return upload('/resume/upload', formData, options)
  },
```

- [ ] **Step 4: 运行测试确认通过**

Run:

```bash
cd web && node --test test/api-error.test.mjs
```

Expected: PASS。

- [ ] **Step 5: 提交（仅在用户明确要求时执行）**

```bash
git add web/src/api/index.js web/test/api-error.test.mjs
git commit -m "feat: support forced resume upload and layout error details"
```

---

### Task 5: 输入页警告卡、强制重试与勾选门禁

**Files:**
- Modify: `web/src/views/ResumeInput.vue`
- Test: `web/test/views/InputFlow.spec.js`

- [ ] **Step 1: 写失败测试**

在 `web/test/views/InputFlow.spec.js` 的 `describe` 内、`uses a named button contract...` 之前追加：

```js
  function layoutBlockedError() {
    return Object.assign(
      new Error('检测到 PDF 文字顺序可能错乱，建议上传 DOCX 或按阅读顺序粘贴文本'),
      {
        code: 'RESUME_LAYOUT_DISORDERED',
        canForce: true,
        signals: [
          'content_before_first_heading',
          'adjacent_headings',
          'personal_info_after_first_heading',
        ],
      },
    )
  }

  it('shows guidance instead of next steps when a PDF layout is blocked', async () => {
    resumeUpload.mockRejectedValueOnce(layoutBlockedError())
    const wrapper = mount(ResumeInput)
    await wrapper.findAll('[role="tab"]')[1].trigger('click')
    const input = wrapper.get('#resume-file')
    Object.defineProperty(input.element, 'files', {
      configurable: true,
      value: [new File(['pdf'], 'resume.pdf', { type: 'application/pdf' })],
    })
    await input.trigger('change')
    await flushPromises()

    expect(wrapper.text()).toContain('PDF 排版顺序可能错乱')
    expect(wrapper.text()).toContain('粘贴文本')
    expect(wrapper.text()).toContain('重新选择文件（推荐 DOCX）')
    expect(wrapper.text()).toContain('仍然尝试识别')
    expect(wrapper.findAll('.action-row')).toHaveLength(0)
    expect(wrapper.vm.currentResumeId).toBe('')

    wrapper.unmount()
  })

  it('forces a retry and requires confirmation before continuing', async () => {
    resumeUpload.mockRejectedValueOnce(layoutBlockedError())
    const wrapper = mount(ResumeInput)
    await wrapper.findAll('[role="tab"]')[1].trigger('click')
    const input = wrapper.get('#resume-file')
    Object.defineProperty(input.element, 'files', {
      configurable: true,
      value: [new File(['pdf'], 'resume.pdf', { type: 'application/pdf' })],
    })
    await input.trigger('change')
    await flushPromises()

    resumeUpload.mockResolvedValueOnce({
      id: 'resume-forced',
      rawText: '简历',
      parserVersion: 'resume-basic-v1',
      parsed: {
        education: [],
        experience: [{
          company: '示例公司',
          position: '实习生',
          description: '',
          bullets: [{ id: 'exp-1-b1', text: '参与用户访谈' }],
        }],
        projects: [],
        skills: [],
        certifications: [],
        otherSections: [],
      },
      layoutWarning: { signals: ['content_before_first_heading', 'adjacent_headings'] },
    })

    await wrapper.get('[data-test="force-upload"]').trigger('click')
    await flushPromises()

    expect(resumeUpload).toHaveBeenLastCalledWith(expect.any(File), { force: true })
    expect(wrapper.text()).toContain('识别结果可能不准确')
    expect(wrapper.text()).toContain('我已核对识别结果，仍要继续')

    await wrapper.vm.goSupplement()
    expect(push).not.toHaveBeenCalled()

    await wrapper.get('input[type="checkbox"]').setValue(true)
    await flushPromises()
    await wrapper.vm.goSupplement()
    expect(push).toHaveBeenCalledWith(expect.objectContaining({ path: '/supplement' }))

    wrapper.unmount()
  })

  it('clears the layout warning when a new file is selected', async () => {
    resumeUpload.mockRejectedValueOnce(layoutBlockedError())
    const wrapper = mount(ResumeInput)
    await wrapper.findAll('[role="tab"]')[1].trigger('click')
    const input = wrapper.get('#resume-file')
    Object.defineProperty(input.element, 'files', {
      configurable: true,
      value: [new File(['pdf'], 'resume.pdf', { type: 'application/pdf' })],
    })
    await input.trigger('change')
    await flushPromises()
    expect(wrapper.text()).toContain('PDF 排版顺序可能错乱')

    resumeUpload.mockReturnValueOnce(new Promise(() => {}))
    Object.defineProperty(input.element, 'files', {
      configurable: true,
      value: [new File(['next'], 'next.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })],
    })
    await input.trigger('change')
    await nextTick()

    expect(wrapper.text()).not.toContain('PDF 排版顺序可能错乱')
    wrapper.unmount()
  })
```

- [ ] **Step 2: 运行测试确认失败**

Run:

```bash
cd web && npx vitest run test/views/InputFlow.spec.js
```

Expected: FAIL，警告文案和 force 重试不存在。

- [ ] **Step 3: 实现页面状态与行为**

在 `web/src/views/ResumeInput.vue` 的 `script setup` 中，`uploading` 声明之后增加：

```js
const layoutWarning = ref(null)
const layoutRiskAccepted = ref(false)
```

在 `clearStaleResult` 之后增加：

```js
function resetLayoutWarning() {
  layoutWarning.value = null
  layoutRiskAccepted.value = false
}

function canProceed() {
  return !layoutWarning.value?.forced || layoutRiskAccepted.value
}

function switchToPaste() {
  method.value = 'paste'
}

function chooseAnotherFile() {
  method.value = 'upload'
  document.getElementById('resume-file')?.click()
}

function forceUpload() {
  if (uploadedFile.value) uploadFile(uploadedFile.value, { force: true })
}
```

把 `uploadFile` 改为接受 force 参数，并在开始时清理旧警告：

```js
async function uploadFile(file, { force = false } = {}) {
  if (processing.value) return

  const ext = '.' + file.name.split('.').pop().toLowerCase()
  const allowed = ['.pdf', '.docx', '.txt']
  if (!allowed.includes(ext)) {
    showToast('仅支持 PDF、DOCX、TXT 格式')
    return
  }

  clearStaleResult()
  resetLayoutWarning()
  resumeText.value = ''
  uploading.value = true
  uploadedFile.value = file

  try {
    const res = await resumeApi.upload(file, { force })
    resumeText.value = res.rawText
    parsedResult.value = res.parsed
    currentResumeId.value = res.id
    if (res.layoutWarning) {
      layoutWarning.value = {
        forced: true,
        message: '本次结果是在 PDF 排版顺序可能错乱的情况下识别的，请逐条核对后再继续。',
        signals: res.layoutWarning.signals || [],
      }
      layoutRiskAccepted.value = false
    }
    showToast('识别成功，请核对结果')
  } catch (e) {
    clearStaleResult()
    if (e.code === 'RESUME_LAYOUT_DISORDERED') {
      layoutWarning.value = {
        forced: false,
        message: e.message,
        signals: e.signals || [],
      }
    } else {
      const requestId = e.requestId ? `（请求ID: ${e.requestId}）` : ''
      console.error('简历上传失败', { code: e.code, requestId: e.requestId })
      showToast('解析失败: ' + e.message + requestId)
    }
  } finally {
    uploading.value = false
  }
}
```

在 `submitResume` 开始时清理警告：

```js
  clearStaleResult()
  resetLayoutWarning()
  submitting.value = true
```

在 `goSupplement` 和 `startAnalysis` 开头增加门禁：

```js
  if (!canProceed()) return
```

- [ ] **Step 4: 实现警告卡模板**

在输入方式区块之后、`<!-- ============= 解析结果展示 ============= -->` 之前插入：

```html
      <!-- ============= 排版乱序警告 ============= -->
      <div v-if="layoutWarning" class="layout-warning" role="alert">
        <van-icon name="warning-o" aria-hidden="true" />
        <div class="layout-warning-body">
          <p class="layout-warning-title">
            {{ layoutWarning.forced ? '识别结果可能不准确' : 'PDF 排版顺序可能错乱' }}
          </p>
          <p class="layout-warning-text">{{ layoutWarning.message }}</p>
          <div v-if="!layoutWarning.forced" class="layout-warning-actions">
            <button type="button" class="layout-action pressable" @click="switchToPaste">
              粘贴文本
            </button>
            <button type="button" class="layout-action pressable" @click="chooseAnotherFile">
              重新选择文件（推荐 DOCX）
            </button>
            <button
              type="button"
              class="layout-action layout-action-primary pressable"
              data-test="force-upload"
              @click="forceUpload"
            >
              仍然尝试识别
            </button>
          </div>
          <label v-else class="layout-confirm">
            <input v-model="layoutRiskAccepted" type="checkbox" />
            <span>我已核对识别结果，仍要继续</span>
          </label>
        </div>
      </div>
```

把主按钮和下一步按钮的禁用条件改为包含版面门禁：

```html
        <van-button
          type="primary"
          block
          round
          :loading="processing"
          :disabled="processing || (!resumeText.trim() && !uploadedFile) || (layoutWarning && !layoutWarning.forced)"
          @click="handlePrimary"
        >
          {{ parsedResult ? '重新识别' : 'AI识别简历' }}
        </van-button>
```

```html
          <van-button
            plain
            block
            round
            type="success"
            :disabled="processing || !canProceed()"
            @click="goSupplement"
          >
            确认，补充额外经历
          </van-button>
          <van-button
            v-if="hasAnalyzableExperience"
            plain
            block
            round
            style="margin-top:8px"
            :disabled="processing || !canProceed()"
            @click="startAnalysis"
          >
            跳过补充，直接分析
          </van-button>
```

在 `<style scoped>` 的 `.empty-hint` 之后增加：

```css
/* ============ 版面乱序警告 ============ */
.layout-warning {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  background: #fff7e6;
  border: 1px solid #ffd591;
  border-radius: var(--radius-md);
  padding: 12px;
  margin-bottom: 16px;
  font-size: 13px;
  line-height: 1.5;
  color: #ad4e00;
}

.layout-warning .van-icon {
  font-size: 18px;
  flex-shrink: 0;
  margin-top: 1px;
}

.layout-warning-body {
  min-width: 0;
}

.layout-warning-title {
  margin: 0 0 4px;
  font-weight: 600;
}

.layout-warning-text {
  margin: 0 0 10px;
  word-break: break-word;
}

.layout-warning-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.layout-action {
  min-height: 2rem;
  padding: 4px 10px;
  border: 1px solid #ffd591;
  border-radius: 6px;
  background: #fff;
  color: #ad4e00;
  font-size: 12px;
  cursor: pointer;
}

.layout-action-primary {
  border-color: #fa8c16;
  background: #fa8c16;
  color: #fff;
}

.layout-confirm {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  cursor: pointer;
}

.layout-confirm input {
  margin-top: 2px;
}
```

- [ ] **Step 5: 运行前端测试确认通过**

Run:

```bash
cd web && npx vitest run test/views/InputFlow.spec.js
```

Expected: PASS，包括原有上传、互斥、失效清理和新增的警告/强制/门禁用例。

- [ ] **Step 6: 提交（仅在用户明确要求时执行）**

```bash
git add web/src/views/ResumeInput.vue web/test/views/InputFlow.spec.js
git commit -m "feat: guide users when resume PDF layout is scrambled"
```

---

### Task 6: 全量回归与真实文件走查

**Files:**
- Verify only

- [ ] **Step 1: 运行服务端全量测试**

Run:

```bash
cd server && npm test
```

Expected: 0 fail。若有既有失败，单独记录，不扩大修复范围。

- [ ] **Step 2: 运行前端全量测试**

Run:

```bash
cd web && npm test
```

Expected: 契约测试和 Vitest 全部通过。

- [ ] **Step 3: 构建前端**

Run:

```bash
cd web && npm run build
```

Expected: `✓ built in ...`，无错误。

- [ ] **Step 4: 真实 PDF 走查**

确保后端已重启到最新代码，然后：

1. 用本次出问题的 PDF 重新上传；
2. 预期收到 422 和「PDF 排版顺序可能错乱」提示卡；
3. 点击「仍然尝试识别」，确认出现黄色警告和复选框；
4. 未勾选时「确认，补充额外经历」「跳过补充，直接分析」不可用；
5. 勾选后可进入补充页；
6. 改传同一份简历的 DOCX，或按阅读顺序粘贴文本，确认不触发警告。

如果第 2 步没有触发警告，记录服务端日志中的 `layoutSignals`，按实际行结构调整检测信号；不要放宽到把正常简历也拦下。

- [ ] **Step 5: 提交（仅在用户明确要求时执行）**

```bash
git add server/services/resumeLayout.js server/utils/appError.js server/controllers/resumeController.js server/test/resumeLayout.test.js server/test/appError.test.js server/test/resumeUploadController.test.js web/src/api/index.js web/src/views/ResumeInput.vue web/test/api-error.test.mjs web/test/views/InputFlow.spec.js docs/superpowers/specs/2026-11-21-resume-layout-disorder-guard-design.md docs/superpowers/plans/2026-11-21-resume-layout-disorder-guard.md
git commit -m "feat: guard against scrambled resume PDF layouts"
```
