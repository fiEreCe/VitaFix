# 精投助手 (JobFit AI) — V0.1 求职作品版

> **证据驱动的 AI 简历教练**：让每次简历修改都有依据、也经得起面试追问。
> 不是帮你写简历，而是教你改简历——AI 只提建议，事实由你确认，最终由你决定。

**产品能力**：连接岗位要求、真实经历、事实审核与修改验证，把"AI 改简历"从不可信的黑盒变成可追溯、可审核、可停止的教练式闭环。

---

## 核心能力

| 能力 | 说明 |
|---|---|
| 🧭 证据驱动的优化 Agent | JD 要求 → 简历事实 → 充分度判断 → 动态追问 → 候选生成 → 强制事实审核 → 用户决定 |
| ✅ 事实确认 | AI 提取的每条事实必须由用户逐条确认，未确认事实不进入候选 |
| 🛡️ 双层事实安全 | 确定性规则 + 独立语义审核，拦截虚构数字、职责夸大、无依据主张 |
| 🔁 修改效果验证 | 每轮修改后计算 Diff、证据覆盖变化与安全状态，追加不可变记录 |
| 🎬 引导演示 `/demo` | 回放真实状态快照，无需实时 AI，30 秒看懂产品闭环 |
| 📊 6 维匹配分析 | 评分环 + 六维雷达图 + 需求逐项比对（保留） |
| 📱 多端响应式 | 手机 / 平板 / 电脑四档布局，Agent 工作台桌面双栏 + 证据上下文栏 |

### 双层事实安全（核心亮点）

大模型改简历会系统性夸大："参与"写成"主导"、"学习"写成"使用"、甚至凭空补数字。本产品用两层防线拦截：

1. **确定性规则**：数字红线（数值 + 单位 + 语义用途）、职责红线（参与/团队 → 主导/负责）、项目状态/证书/技能/学习经验扩大、事实引用有效性。
2. **独立语义审核**：候选与引用事实必须存在最低语义重叠，阻断"完全无关的自我介绍"混入。

审核异常、超时或格式非法一律降级为 `unavailable`，**绝不默认通过**。

---

## 用户旅程

```
首页 → JD 输入(粘贴/截图OCR) → 简历输入(粘贴/上传PDF·DOCX·TXT)
  → 补充经历(可选) → 证据匹配 → 选择优化任务 → 动态追问与事实确认
  → AI 候选(强制审核) → 采用/编辑/拒绝 → 修改效果验证 → 历史管理
```

**引导演示**：点击首页"查看引导演示"进入 `/demo`，按真实状态结构逐步回放完整闭环，不调用实时 AI。

---

## 前端视觉基线

后续前端开发统一遵循 [前端视觉规范](docs/product/12-frontend-visual-guidelines.md)：米色背景、浅绿装饰、墨绿主操作，首页使用文楷展示标题，正文与工作台使用系统无衬线字体。该规范包含颜色色值、字体与字号、配图、组件、响应式及交付检查清单。

首页、JD 输入页、简历输入页、补充经历页、独立历史记录页、引导演示页、新版证据工作台（含分析等待与失败状态）及最终结果汇总页已完成此风格；旧版工作台、旧版匹配分析结果及工作台外层会话不可用等状态仍待迁移。主题变量在 `web/src/styles/forest-theme.css` 中，按页面显式启用。旧版蓝色主题与 Apple 风格视觉方案不作为新开发的默认样式。开始前端修改前先阅读 [web/AGENTS.md](web/AGENTS.md) 和上述规范。

## 技术栈

| 层 | 技术 |
|---|---|
| 前端 | Vue 3.5 (Composition API) + Vant 4 + Vite 8 |
| 后端 | Express 5 + Mongoose 9 |
| 数据库 | MongoDB |
| AI | DeepSeek API (`deepseek-chat`) |
| OCR / 文件解析 | Tesseract.js (中文+英文) / pdf-parse v2, mammoth |
| 测试 | Node test runner、Vitest + Vue Test Utils + jsdom、Playwright (Edge 通道) |
| 部署 | Railway（公开部署验证进行中） |

---

## 质量基线（全部本地可重跑）

| 项 | 基线 | 命令 |
|---|---|---|
| 后端测试 | 114/114 | `cd server && npm test` |
| PF-002 固定评测 | 42/42（12 端到端 + 30 原子） | `cd server && npm run evaluate:pf002` |
| 前端契约 + 单元 | 15/15 + 36/36 | `cd web && npm run test` |
| 浏览器验证 | 31 通过 / 8 按设计跳过 / 0 失败 | `cd web && npm run test:e2e` |
| 生产构建 | 通过 | `cd web && npm run build` |

> Playwright 三视口（390×844 / 768×1024 / 1440×1000）× 8 路由，覆盖无横向溢出、键盘焦点、200% 缩放、降动效等验收项。生成截图存于 `web/e2e/screenshots/`（默认忽略，设 `UPDATE_SCREENSHOTS=1` 生成）。

---

## 交付材料

- [Agent 六要素图](docs/product/portfolio-agent-map.md)：目标、状态、工具、分支、审核、停止条件
- [产品案例说明](docs/product/portfolio-case-study.md)：问题、决策、边界、实现、结果
- [三条简历描述](docs/product/portfolio-resume-bullets.md)：基于真实实现与测量结果
- [PF-002 评测报告](server/evaluations/reports/pf002-report.md)：样本、失败案例、修复方式、前后回归对比
- [开发交接文档](docs/product/11-development-handoff-2026-07-27.md)：当前分支、已完成、未完成与接手命令

## 截图

手机首页 · 桌面 Agent 工作台 · 桌面分析结果（内容为合成演示数据）：

| | | |
|---|---|---|
| ![手机首页](docs/product/assets/v01-phone-home.png) | ![桌面 Agent 工作台](docs/product/assets/v01-desktop-agent.png) | ![桌面分析结果](docs/product/assets/v01-desktop-result.png) |

---

## 关键设计决策

1. **AI 只提建议，不替用户决定**：所有进入候选的事实必须用户逐条确认；最终文本由用户采用、编辑或拒绝。
2. **无登录、设备 ID 隔离**：前端首次访问自动生成设备 ID，所有请求携带 `X-User-Id` 请求头，后端按用户过滤数据。这是 V0.1 单会话边界，**不是正式账号体系**（账号、跨设备同步属后续 MVP）。
3. **异步分析 + 崩溃恢复**：AI 分析耗时较长，采用 `202 Accepted` + 轮询；Agent 状态机用原子 claim + 租约 + 心跳续租，进程崩溃后可恢复，旧 worker 无法覆盖新结果。
4. **"文本变好"与"事实安全"分开算**：修改效果验证的 `changeOutcome` 与 `safetyStatus` 独立判定，文本改善不等于事实通过。
5. **可停止，不无限循环**：每任务最多三轮有效追问，答非所问澄清一次；用户明确"没有做过"判为能力缺口，不生成虚构经历；候选连续审核失败则停止自动生成。

---

## 项目结构

```
精投助手demo/
├── web/                     # 前端 (Vue 3 + Vite + Vant)
│   ├── src/views/           # 8 个页面 (首页/输入/Agent 工作台/结果/历史/演示…)
│   ├── src/components/      # 共享 UI、Agent 子组件、图表组件
│   ├── src/styles/          # tokens + base + 响应式布局
│   ├── e2e/                 # Playwright 浏览器验证
│   └── test/                # 契约测试 + Vitest 单元测试
├── server/                  # 后端 (Express 5 + Mongoose 9)
│   ├── services/agent/      # Agent 编排、审核、修改验证
│   ├── domain/agent/        # 确定性 guardrails、策略
│   ├── evaluations/         # PF-002 固定评测 (42 例) + 版本化报告
│   ├── scripts/             # 评测、所有权迁移
│   └── test/                # 后端测试
├── docs/product/            # 产品文档与交付材料
└── README.md
```

---

## 本地开发

### 证据匹配工作台（新流程）

已实现实施规格第 3、4 节的工作台流程与最多两轮召回。新建会话通过 `server/.env` 中的 `EVIDENCE_WORKBENCH_V2_ENABLED=true` 启用；未启用时沿用原入口。已有版本 2 会话仍可查看和操作。

启用前配置 `EMBEDDING_API_KEY`、对应地域兼容接口的 `EMBEDDING_BASE_URL`，默认模型 `text-embedding-v4`、维度 1024。LLM 继续使用现有 DeepSeek 配置，可用 `EVIDENCE_JUDGE_MODEL`、`REVISION_MODEL` 分别覆盖。完整变量见 `server/.env.example`。向量服务未配置或不可用时会显示可重试错误，不用关键词结果冒充证据判断。

新流程按 JD 原文展示五类证据关系；首次默认展示最多三条相关经历，支持原文定位、选择修改 bullet、手选证据评估、任务局部补充、候选审核、编辑后重新检查、采用/保持原文/跳过与复制。相关性检索和事实支撑分开，partial/transferable/pending 均不触发第二轮。只有首轮完整成功且全无相关证据时，才分批检查剩余单元；刷新和重试复用已存轮次与批次。

集中端到端验证：安装前后端依赖后，在 `web` 运行 `npm run test:e2e:workbench`。测试使用真实 Express 路由、临时 MongoDB 副本集、本地合成模型 HTTP 服务和 Edge 浏览器，不访问生产数据库或收费模型。首次运行需要下载 MongoDB 测试二进制；测试依赖要求 Node.js 20.19+。这验证产品流程与召回规则，不代表真实模型效果评测。

```bash
# 1. 安装依赖
cd web && npm install
cd ../server && npm install

# 2. 配置环境变量 (server/.env)
# MONGODB_URI=你的MongoDB连接串
# DEEPSEEK_API_KEY=你的DeepSeek API Key
# VITAFIX_ACCESS_CODE=下方命令生成的访问码

# 3. 启动后端 (端口 3000)
cd server && npm run dev

# 4. 启动前端 (端口 5173，自动代理 /api 到后端)
cd web && npm run dev
```

### 运行测试

```powershell
cd server
npm.cmd test
npm.cmd run evaluate:pf002      # 注意：脚本硬编码输出到 evaluations/reports

cd ..\web
npm.cmd test
npm.cmd run test:e2e            # 需安装 Edge 通道
npm.cmd run build
```

---

## 部署

### 架构

- **前端 → Vercel**：Vite 静态托管（根目录 `vercel.json` 已配置构建与路由）。
- **后端 → Railway**：Express API 保持在线；Vercel 将 `/api/*` 反向代理到 `https://vitafix-production.up.railway.app/api/*`（浏览器同源，无需 CORS 处理）。
- 前端使用相对路径 `/api`，无需前端环境变量。
- 后端地址在三处声明：`vercel.json` 的 `/api/(.*)` rewrite、`api/resume/upload.js`、`api/jd/ocr.js`。后两者可用 Vercel 环境变量 `RAILWAY_API_BASE` 覆盖；更换 Railway 域名时三处必须同步，`server/test/deploymentConfig.test.js` 会校验一致性。

### Vercel 接入（首次）

1. 将本仓库连接到 GitHub（`main` 分支已推送，含 `vercel.json`）。
2. 在 Vercel Dashboard → **Add New Project → Import** `fiEreCe/VitaFix`。
3. Vercel 自动读取根目录 `vercel.json`（`framework: vite`、`installCommand`、`buildCommand`、`outputDirectory`、`rewrites`），无需额外配置。
4. 点击 **Deploy**。生产域名即可访问；`/api/*` 自动代理到 Railway。

### 部署状态

- **本地代码与自动化基线**：已完成（见上文质量基线）。
- **真实数据迁移**：已完成。所有权迁移（dry-run + 正式）在确认备份后执行：0 冲突、15 条历史孤立记录按设计保留；Supplement 部分唯一索引已在真实 MongoDB 验证存在。
- **公开部署验证**：后端访问已恢复（2026-11-15）。Railway `https://vitafix-production.up.railway.app/api/health` 返回 200；Vercel `https://vita-fix.vercel.app/api/health` 返回 200 且透传 `X-Powered-By: Express`；业务接口返回契约内响应。域名未变化，三处代理地址无需调整。人工 UI 烟测仍待完成。
- 后端生产环境需配置 `MONGODB_URI`、`DEEPSEEK_API_KEY` 和 `VITAFIX_ACCESS_CODE`。Railway 启动命令设置了 `NODE_ENV=production`，健康检查路径为 `/api/health`。

### 实时服务访问与用量

在本机生成随机访问码，把它写入本地 `server/.env` 或 Railway 后端服务的 `VITAFIX_ACCESS_CODE` 变量。部署前端时无需配置访问码。将访问码单独交给获准使用实时服务的体验者。

```bash
node -p "require('node:crypto').randomBytes(32).toString('base64url')"
```

首次使用受保护的 API 时，网页会提示输入访问码。通过后，浏览器获得 12 小时有效的会话 Cookie。更换访问码并重启后端会使以前的会话失效。缺少有效的服务端访问码时，业务 API 会拒绝请求。内置演示和健康检查仍可公开访问。

生产环境默认每天最多向 DeepSeek 发送 200 次请求，向向量服务发送 300 次请求，重试也计入。额度在 UTC 零点重置，由同一 MongoDB 中的服务实例共享。可通过 `DEEPSEEK_DAILY_REQUEST_LIMIT` 和 `EMBEDDING_DAILY_REQUEST_LIMIT` 调整，设为 `0` 可暂停对应服务。

---

## 隐私说明

- 你提交的简历与 JD 数据仅用于本次分析，按设备 ID 隔离存储。
- 当前为单会话求职作品版：无账号、无跨设备同步、无长期证据库。
- 演示模式 `/demo` 只使用内置合成快照，不发送任何真实数据。
- 所有测试与评测用例使用合成数据，不包含真实简历、凭据或模型敏感输出。

---

## 路线图

- [x] 证据驱动的简历优化 Agent（追问、事实确认、候选审核）
- [x] 双层事实安全（确定性规则 + 独立语义审核）+ 42 例固定评测
- [x] 修改效果验证闭环（Diff、证据覆盖、安全状态、不可变记录）
- [x] 引导演示 `/demo`（静态快照、漏斗隔离）
- [x] Apple 风格响应式重构（手机/平板/电脑）
- [ ] 公开部署回归与人工烟测证据
- [ ] 真实 MongoDB 所有权迁移与索引验证
- [ ] 账号体系、长期证据库、多岗位版本（产品 MVP）
# 数据保留与删除

Analysis 自创建起保留 7 天，AgentSession 使用创建时设置的 expiresAt（默认创建后 7 天）。编辑、重试和继续任务不延长期限；满 7 天的任务包括未完成任务也进入清理范围。MongoDB TTL 可先行删除会话，TTL 执行时间不精确。

服务启动时及之后每 24 小时扫描过期任务和材料。健康运行时通常在到期后下一次扫描删除；停机、数据库故障或事务失败会延后至恢复后的成功扫描，不能承诺到期瞬间删除。JD、Resume、Supplement 从首次导入/创建计时，满 7 天且没有任何保留记录引用时删除；共享材料可随引用记录保留更久。补充材料还检查 resumeId 的任务引用。

历史页面支持分别删除匹配分析和 Agent 会话。删除会移除当前记录的结果、输入快照、内嵌事实、任务和交接内容，并删除属于当前用户、没有其他 Analysis 或 AgentSession 引用的独占材料；其他用户材料不删除。删除最后一个引用时，独占材料无需等满 7 天。重复删除返回成功，记录不存在不透露其他用户的信息。事务失败全部回滚，可重试。异步结果更新不使用 upsert，不会重新创建已删除记录。删除不撤回已发送给 AI 服务或用户已下载的副本。

**部署要求**：引用创建及删除使用 MongoDB 事务，需要副本集或支持事务的分片集群；单机 standalone 不支持此功能，删除返回 503，创建也会失败。不得绕过事务降级执行。创建引用会写入材料 retentionVersion，与并发删除形成写冲突，由事务自动重试；过期扫描同样使用事务。应用外的直接数据库写入不受此保护。

既有记录不需要批量改写日期或 TTL 索引；新 retentionVersion 在首次使用时自动建立。无 expiresAt 的旧会话按 createdAt 回退。没有 userId 的遗留数据无法安全归属，保守保留，须另行审计。**部署后首次启动会扩大清理范围**，涵盖过期未完成任务、过期会话和孤立导入材料；生产上线前须单独确认影响范围，本次开发未执行生产清理或迁移。

生命周期与验证细节见 [数据保留验证记录](docs/data-retention-validation.md)。
