# PDF 版面乱序检测与引导 设计

- 日期：2026-11-21
- 状态：待用户评审
- 范围：简历 PDF 上传入口的版面顺序检测、错误返回与前端引导
- 关联：`docs/product/modules/resume-parsing-basic-prd.md`

## 1. 背景

一份真实 PDF 上传后，解析结果把“个人技能”内容放进了实习经历，并把多个项目合并。核对服务端保存的 `rawText` 行号后确认，问题不在提示词或标题词库：

- 第 5 行才是「项目经历」标题，但第 1–4 行已经是项目内容；
- 第 20 行才是「个人技能」标题，但第 13–19 行已经是技能条目；
- 第 21 行出现姓名，第 26 行出现电话/邮箱，个人信息夹在正文中间。

也就是说，PDF 文本流顺序与视觉阅读顺序不一致（双栏、侧边栏或内容流乱序）。模型看到的是错位上下文，因此把技能条目接在实习公司后面，把多个项目合并。逐行语义标注实验也表明，模型仍会把第 13–15 行判成实习经历，单纯改提示词不可靠。

PRD 明确暂不支持双栏阅读顺序重建，但要求“严重乱序时提示改用文本”。本设计在不做版面重建的前提下，阻止明显乱序的 PDF 静默产出错误结果，并给用户可执行的替代路径。

## 2. 目标与非目标

### 目标

1. 在 PDF 提取文本后、调用 AI 前，用轻量规则识别明显的文本流乱序。
2. 命中时返回明确错误，不调用 AI、不保存半成品，引导用户上传 DOCX 或按阅读顺序粘贴文本。
3. 用户明确选择“仍然尝试识别”时允许继续，但响应带警告，前端要求勾选确认后才能进入下一步。
4. 记录检测信号和强制标记，便于后续统计与调参。

### 非目标

- 不做 PDF 坐标提取、分栏重建、跨页拼接或表格识别。
- 不修改 AI 提示词、匹配算法或事实规则。
- 不自动改写、删除或重新归类已经解析出的内容。
- 不对 DOCX、TXT、粘贴文本做版面检测。

## 3. 检测规则

新增纯函数 `detectLayoutDisorder(lines, headings)`，放在 `server/services/resumeLayout.js`。只读取规范化文本和标题位置，不调用 AI，不返回正文。

### 3.1 信号

| 信号 | 规则 | 本次样本 |
|---|---|---|
| `content_before_first_heading` | 第一个标题之前存在至少 2 行“结构化正文”。结构化正文指：去空白后长度 ≥ 20，或匹配日期区间（如 `2024.09 -- 2028.06`），或以列表标记开头。姓名、电话、邮箱、微信、求职意向、URL 等个人信息行不计入。 | 命中（第 1–4 行） |
| `adjacent_headings` | 任意两个标题行之间没有非空正文。 | 命中（第 5 行「项目经历」紧接第 6 行「教育背景」） |
| `personal_info_after_first_heading` | 第一个标题之后出现电话、手机、邮箱、`@` 或求职意向行；且最近的前一个标题不是「个人信息 / 基本资料 / 联系方式」类标题。 | 命中（第 26 行） |

### 3.2 判定

- 没有识别到任何标题时，不做判定（交给 AI）。
- 命中信号数 ≥ 2 时判定为疑似乱序。
- 正常简历（姓名、电话、邮箱都在第一个标题之前，标题之间都有正文）不应命中。
- 明确的「个人信息」标题下出现联系方式是合法结构，不命中第三个信号。

### 3.3 返回

```js
{
  suspicious: true,
  signals: ['content_before_first_heading', 'adjacent_headings', 'personal_info_after_first_heading'],
}
```

只返回信号名，不返回行内容。

## 4. 后端行为

### 4.1 上传流程

仅对 `.pdf` 在“提取文本 → 规范化”之后、调用 `resumeParser.parse` 之前执行检测。

- 未命中：保持现有流程。
- 命中且未带 `force=1`：不调用 AI、不保存，返回 422。
- 命中且带 `force=1`：继续正常解析；成功响应增加 `layoutWarning`。
- `.docx`、`.txt` 和粘贴文本入口不执行检测。

### 4.2 错误响应

新增错误码 `RESUME_LAYOUT_DISORDERED`，状态 422，`retryable: false`，并附带：

```json
{
  "error": {
    "code": "RESUME_LAYOUT_DISORDERED",
    "message": "检测到 PDF 文字顺序可能错乱，建议上传 DOCX 或按阅读顺序粘贴文本",
    "retryable": false,
    "requestId": "resume_xxx",
    "canForce": true,
    "signals": ["content_before_first_heading", "adjacent_headings", "personal_info_after_first_heading"]
  }
}
```

`canForce` 和 `signals` 通过扩展 `publicError` 的 `details` 透出，`details` 只能补充字段，不能覆盖 `code`、`message`、`retryable` 和 `requestId`；其他错误格式不变。

### 4.3 强制尝试

- 入口：`POST /api/resume/upload?force=1`。
- 成功响应增加：

```json
{
  "layoutWarning": {
    "signals": ["content_before_first_heading", "adjacent_headings"]
  }
}
```

- 正常 PDF 不返回该字段。

### 4.4 诊断日志

沿用 `[简历解析]` 阶段日志，新增：

- `layoutSignals`：命中的信号名数组；
- `layoutForced`：是否为强制尝试；
- `stage = "layout_check"`（命中且未强制时）。

不记录正文、行内容或提示词。

## 5. 前端行为

### 5.1 错误提示

`ResumeInput` 收到 `RESUME_LAYOUT_DISORDERED` 时：

- 保留已选文件，清除旧解析结果和 `resumeId`；
- 显示警告卡，文案说明检测到的原因，并提供三个操作：
  1. 切换到「粘贴文本」；
  2. 重新选择 DOCX；
  3. 仍然尝试识别（带 `force=1` 重试）。

### 5.2 强制结果警告

强制尝试成功后：

- 显示黄色警告条：“本次结果是在 PDF 排版顺序可能错乱的情况下识别的，请逐条核对后再继续。”
- 显示复选框「我已核对识别结果，仍要继续」；
- 未勾选时禁用「确认，补充额外经历」和「跳过补充，直接分析」；
- 勾选后才能进入下一步。

### 5.3 状态清理

- 重新上传文件或点击「重新识别」时，清空警告、复选框和旧 `resumeId`。
- 普通解析成功且无 `layoutWarning` 时不显示任何警告。

### 5.4 API 客户端

`resumeApi.upload(file, { force = false } = {})`：

- `force` 为 true 时请求 `/resume/upload?force=1`；
- `readError` 把 `canForce`、`signals` 复制到前端 Error 对象，供页面分支使用。

## 6. 测试

### 6.1 检测器

- 用本次文件的行号结构做脱敏 fixture：标题前正文、紧邻标题、个人信息出现在标题后 → 命中 3 个信号。
- 正常简历：姓名/电话/邮箱在第一个标题之前，标题之间都有正文 → 不命中。
- 「个人信息」标题下出现电话/邮箱 → 不命中第三个信号。
- 没有标题的纯文本 → 不命中。
- 标题前只有姓名和联系方式 → 不命中。

### 6.2 控制器

- 疑似 PDF 返回 422，简历解析和保存均未执行。
- `force=1` 时正常解析，响应带 `layoutWarning`。
- 正常 PDF 不返回 `layoutWarning`。
- 同样乱序的 DOCX/TXT 不触发检测。
- 请求 ID 和阶段日志字段存在。

### 6.3 前端

- 422 后显示警告卡，不显示下一步操作，不保留旧 `resumeId`。
- 点击「仍然尝试识别」调用 `resumeApi.upload(file, { force: true })`。
- 强制成功显示警告条，复选框未勾选时下一步按钮禁用，勾选后启用。
- 重新上传后警告和勾选状态清空。
- 现有上传、互斥状态和错误恢复测试保持通过。

## 7. 风险与限制

- 规则是启发式，可能漏报（例如排序列错但不触发三个信号）或误报（例如用户故意把联系方式放在正文中间）。
- 误报时用户可以选择强制尝试，不会完全阻断。
- 强制解析复杂版式仍可能得到错误结果，但不会再静默进入 Agent 事实确认。
- 不做版面重建，因此无法自动修复双栏/侧边栏；需要根治时应另立项目评估坐标提取方案。
- 检测只覆盖 PDF；DOCX 的段落顺序由 mammoth 保留，通常不受此问题影响。

## 8. 实施范围

预计改动：

- `server/services/resumeLayout.js`：检测函数与标题别名补充；
- `server/utils/appError.js`：错误详情透出；
- `server/controllers/resumeController.js`：PDF 检测、force 分支、警告返回、日志字段；
- `server/routes/resume.js`：无需新增路由，沿用上传入口的 query 参数；
- `web/src/api/index.js`：upload force 参数、错误字段透传；
- `web/src/views/ResumeInput.vue`：警告卡、强制重试、勾选门禁、状态清理；
- 对应服务端与前端测试。
