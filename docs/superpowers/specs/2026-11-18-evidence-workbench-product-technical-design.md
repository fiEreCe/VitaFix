# 精投助手：证据匹配工作台产品流程与技术实现说明书

- 文档日期：2026-11-18（Asia/Shanghai）
- 文档版本：1.0
- 状态：基于用户已确认范围的实施规格；本文不表示功能已经开发或通过验收。
- 适用项目：当前 Vue 3 / Express / MongoDB 精投助手 demo。
- 交付范围：产品流程、页面行为、数据协议、模型选型、接口、改造位置、评测与验收放在同一份文档。
- 本文中的“首版”指本次优化版本，不是原有仓库的历史版本号。
- 决策优先级：本次用户明确确认的范围 > 本文实现规则 > 历史产品文档。历史会话不自动套用新语义。

## 1. 已确认范围与目标

### 1.1 用户确认的产品规则

1. 用户输入 JD 和简历；简历原文默认采信，不逐条确认。
2. 简历以 bullet 为主要检索单元，带上项目、角色和原文位置。
3. 一条 JD 原文对应一个工作台模块。复合要求只在模型内部拆解，不增加独立页面任务。
4. 先召回，再由 LLM 判断单条及组合证据关系。候选默认展示三条，不能为凑数加入不相关内容。
5. 只有首轮未找到相关证据，才允许再召回一次。每条 JD 最多两个语义召回轮次。
6. “部分支持”“可迁移支持”“待确认”线索都不属于没有相关证据，不能因为缺少“直接支持”而补召回。
7. 证据关系使用且只使用用户确定的五类标签。
8. 用户明确补充的事实默认采信，整理后可编辑，不增加独立的逐条确认步骤。
9. 模型猜测不得自动成为事实；事实支持检查和候选审核仍然保留。
10. 用户明确没有相关经历后停止追问；不知道、记不清、不愿补充与没做过分开处理。
11. 采用候选仅保存到当前 JD 任务，支持复制；不回写原简历，不自动合并完整简历。
12. 首版不做跨 JD 任务联动、已采用版本自动更新或冲突合并。

### 1.2 产品目标

帮助用户看清每条岗位要求有哪些经历可支撑、缺少什么信息、哪条简历表达值得修改，最终得到有事实来源的候选表述。

核心结果是“得到一条可用且有依据的表达所需的时间”和“表达的岗位相关性、具体性、事实支持程度”。标签数量、模型评分变高、文本变长不直接代表成功。

### 1.3 首版不做

账号体系、跨设备同步、长期经历库、跨岗位版本管理、完整简历自动重写与排版、自动验证经历现实真实性、专用模型微调、专用向量数据库、线上 Reranker、自主多 Agent 协作。

原有六维匹配分析可保留为旧入口，但不决定新工作台标签；其评分不能替代证据判断。现有隐私与七天保留、删除策略继续适用。

## 2. 证据标签、处理状态与可生成条件

### 2.1 五类证据关系

| 中文标签 | 内部枚举 | 判定含义 | 典型后续操作 |
| --- | --- | --- | --- |
| 直接支持 | direct | 本人确实做过要求中的事情，责任和场景也相符；以用户提供材料为事实前提 | 查看修改建议；已有表达足够好时保持原文 |
| 部分支持 | partial | 做过其中一部分，但范围或责任程度不足 | 展示已支持部分与缺口；选择补充或限定范围改写 |
| 可迁移支持 | transferable | 场景不同，但有明确、可解释的相邻能力 | 展示迁移依据与边界；生成不冒充直接经验的表达 |
| 待确认 | pending | 有相关线索，但影响判断的关键事实不清楚 | 一次问清最关键的信息；也可跳过 |
| 无支持或存在冲突 | none_or_conflict | 现有事实不支持，或明确与要求不符 | 区分原因，允许补充；明确没做过时停止 |

重要规则：

- 标签不是事实核验结论，不能使用“平台已核实”“保证胜任”等表述。
- 学习过、课程练习、生产环境经验、团队职责与个人职责分别判断。
- 部分支持与可迁移支持不能只按一个固定分数比较高低；迁移价值与岗位要求有关。
- none_or_conflict 另存 reasonCode：no_evidence、explicit_conflict；界面仍只有一个合并标签。
- pending 只用于材料语义不清楚；API 失败、JSON 非法、引用错误不能使用此标签。
- 明确写“没有设计过实验”是可引用的反向证据，不得藏掉。第二轮可以寻找其他经历，但不能冲掉同一事项的明确否认。
- 未找到证据不等于没有能力。文案使用“当前材料未找到支持证据”。

### 2.2 模型内部的复合要求判断

对“开展用户研究，并据此判断需求优先级”，内部形成两个必要判断点，并保留“据此”的关联约束：

- 开展用户研究；
- 基于该研究做需求取舍。

用户只看到原始 JD 模块和一句必要缺口说明。模型拆解不得扩大 JD 范围，例如不能从“用户研究”自行增加“商业营收成果”要求。

每个内部判断点先给五类关系之一，再按以下规则给整体建议：

1. 所有必要点直接支持，且 JD 要求的角色、场景及关联得到满足，才可以整体 direct。
2. 已有直接或部分支持，但还有必要点缺失，整体通常 partial。
3. 没有直接经验，但存在可解释的相邻能力，整体 transferable。
4. 没有足够已知证据形成上述判断，但存在关键事实不清楚的线索，整体 pending。
5. 其余为 none_or_conflict，保留缺失和冲突的具体原因。

冲突不能由“多数正面证据”投票消除。若冲突只针对某项目，不得扩大为对所有项目的否定；若影响关键要求，整体不得 direct。整体标签、必要点和理由存在矛盾时，后端拒收结果，返回处理异常或有限重试。

### 2.3 支撑程度与生成资格分开

整体 partial 不代表不能生成；direct 也不代表必须改写。

生成资格由选定内容的事实是否足以支持拟写主张决定：

- direct：可针对目标要求改写，但不得增加事实。
- partial：可以仅写已经做过的部分，不冒充覆盖全部要求。
- transferable：保留原场景，解释能力，不把课程项目写成商业项目等。
- pending：先问清会影响拟写主张的关键点；非关键未知字段可留空，不强迫补齐全部字段。
- none_or_conflict：没有可写事实时不生成“匹配该要求”的候选；允许改选证据、补充或跳过。

没有结果数字不构成禁止生成的充分理由。不得为满足固定模板而编数字或循环追问。

## 3. 用户端完整流程

### 3.1 页面及主路径

```text
首页
→ 输入 JD（粘贴 / 截图 OCR）
→ 输入简历（粘贴 / PDF / DOCX / TXT）
→ 可选补充经历
→ 开始分析
→ 解析与上下文关联
→ 首轮召回与证据判断
→ 仅对无相关证据的 JD 补召回一次并判断
→ 工作台（每条 JD 一个模块）
→ 详情：查看证据、选择修改对象、补充或跳过
→ 生成候选
→ 事实审核
→ 采用 / 编辑后检查 / 拒绝 / 保持原文
→ 当前任务结果与复制
```

沿用已有 Home、JdInput、ResumeInput、Supplement、AgentWorkbench、AgentSummary、History 页面入口。工作台详情首版放在同一页面的详情区，不要求新增路由。手机使用单栏，桌面允许列表与详情并列。

### 3.2 输入阶段

- 上传与 OCR 复用现有能力及 20MB 文件上限。
- 保留完整 rawText；模型解析结果不能覆盖原文。
- OCR 或文件提取后允许用户预览、纠正文本文字；这是可选纠错，不是逐条事实确认。
- 没有可用正文时停止，不生成空事实，也不把解析失败标为证据缺失。
- 首版工程上限：JD 最多 40 个模块、简历最多 200 个检索单元；超过时明确提示缩减或拆分，不静默截断。原文每份最多 50,000 字符。上限为资源保护参数，非效果结论。
- 输入提交后生成本次会话快照。开始分析后修订整个原始材料应新建会话；首版不做会话内原材料全局编辑与重算。

### 3.3 分析阶段

分析异步运行，前端展示真实阶段，不伪造百分比：

1. 正在读取岗位与简历；
2. 正在查找相关经历；
3. 正在判断证据关系；
4. 正在补查未找到证据的要求（仅有实际补查时出现）；
5. 分析完成，进入工作台。

处理失败保留已完成阶段并提供重试。完整分析成功后再开放首版工作台操作，避免部分结果仍在后台变化时编辑任务。已经完成的计算不因恢复而重新运行。

### 3.4 工作台总览

每个模块包含：

- JD 原文，保持原始顺序，不自动隐藏不匹配条目；
- 整体五类关系标签、文字与图标；颜色只是辅助；
- 一句依据或缺口说明；
- 默认最多三条证据预览，显示项目名称和原文；
- “查看详情”“补充经历”入口及任务进度；
- 如有多余相关内容，显示“查看其他相关经历”。

若整体 direct，使用明确但克制的正向样式；其余标签分别可识别，不把所有非 direct 显示成失败红色。冲突在文字中单独解释。

证据条数不足三条如实展示。没有正向证据时可以展示反向事实及原因，但不能把它称为可用于生成的证据。

### 3.5 详情区

详情分为四部分：

1. **岗位依据**：JD 原文、必要缺口；内部拆解默认不铺开成多个任务。
2. **证据列表**：前三条默认展开，其他结果可展开。每条有原文、项目/角色、五类关系、支持和不支持的部分。
3. **修改选择**：推荐一条目标 bullet，并说明“为何值得改 / 已经足够无需改”。用户可改选。
4. **行动区域**：按状态提供生成、补充、保持原文、跳过、重试。

首版一次候选只改写一个目标 bullet。可以引用同项目其他事实，也可以参考不同项目分别证明能力；但不得把多个项目合并成看似同一项目的一条成果。涉及多个项目时，用户分次选择目标 bullet，其他经历作为判断背景。

手动选择从本会话已解析单元列表中选择，必须经过同样的证据判断。此操作是用户指定证据评估，不执行新的语义检索，不消耗或重置两轮召回额度。没有提供“再搜一遍”按钮。

## 4. 最多两轮召回的严格定义

### 4.1 启动补召回的唯一条件

首轮模型评估完整成功，所有有效候选均不属于 direct、partial、transferable、pending，且组合判断也没有上述支持或线索，才认为“未找到相关证据”，允许第二轮。单条与组合结论互相矛盾时先按协议异常处理，不能触发补召回。

以下情况不触发补召回：

- 只有 partial，缺少 direct；
- 只有 transferable；
- 有 pending 线索，需要追问；
- 有些候选已经找到证据，有些不相关；
- 语义判断失败、候选判断未完成；
- 用户不喜欢候选措辞或点击刷新。

首轮无候选但检索成功、材料完整，也符合补召回条件；嵌入 API 异常或数据不完整不符合。

### 4.2 首轮

- 为每条 JD 原文及其有原文依据的检索短语生成查询向量。
- 与当前用户、当前会话的所有简历单元进行相似度计算。
- 同时进行关键词/技能同义词排名，取两路前若干条的并集。
- 使用排名融合，去重后首轮最多 8 个单元。
- 附带所属项目上下文，不占用额外候选名额；如额外引入另一条 bullet 作为证据，必须显式纳入候选并记录 ID。
- LLM 评估全部候选，而不是仅评估最终展示的三条。

### 4.3 第二轮

首版采用一次“扩大范围补查”，不依赖不断改写 query 碰运气：

- 取当前会话未被首轮评估的其余简历单元；
- 不再用首轮的相似度门槛过滤，避免同一漏检重复发生；
- 在单份简历最多 200 单元的范围内分批评估；
- 合并首轮与第二轮的结果，重新进行整体判断；
- 若没有剩余单元，记录第二轮跳过原因 all_units_examined，直接进入无支持说明/补充入口。

多个批次属于同一个第二轮，不是第三、第四轮。控制每批最多 8 个单元，并同时控制输入 token 预算；超长单元按段落组成同一父单元的子片段，保留来源，不静默裁掉关键事实。

第二轮完成后仍无支持：展示“当前简历未找到相关支持”，用户可补充、手动选已有经历或跳过，不再自动检索。

### 4.4 轮次、网络重试与恢复

- roundNumber 的合法值仅为 1、2，范围为每个 JD 任务。
- 检索集合、输入版本、操作 ID、完成批次都持久化。
- 同一轮相同输入的超时重试是同一操作；不能换 query、扩候选或清空轮次。
- 首版网络错误最多自动重试 1 次；后续由用户重试同一失败操作。
- 刷新、worker 恢复、模型审核重试、补充经历不能把轮次改回 0。
- 用户补充事实后，只评估新增事实与已有证据，不发起第三轮检索。
- 创建全新会话才开始新的召回预算。

“最多两轮”约束的是语义搜索范围扩展，不是物理 HTTP 请求总数。需要同时观测轮次数、物理请求数和第二轮批次数，避免隐性成本失控。

## 5. 追问、补充、跳过与停止

### 5.1 追问策略

只针对当前 JD 的关键缺口，每次一个问题，优先问会改变证据判断或拟写主张的信息。不要求用户填完 action、method、result 等所有字段。

首版沿用最多 3 轮有效回答的预算；答非所问允许澄清一次。到达上限后提供跳过、手动补充、基于已有事实保守改写（具备生成资格时），不自动开启下一轮。用户主动补充仍可评估，但不恢复自动追问额度。

### 5.2 回答处理

| 回答类型 | 内部质量值 | 后续行为 |
| --- | --- | --- |
| 明确提供相关行动、角色等 | relevant / partial | 提取有原文依据的新增事实，默认采信，重新判断当前 JD |
| 明确没做过 | not_done | 保存否认事实，停止针对该事项追问；复合 JD 的其他已知支持不抹除 |
| 不知道、记不清 | unknown | 不判能力缺失，保留待确认/信息不足；可跳过 |
| 不愿补充 | skipped，由用户动作产生 | 停止追问，保持现有证据关系 |
| 答非所问 | off_topic | 澄清一次，再无关则交回控制权 |
| 与原材料冲突 | contradictory | 展示具体冲突并问清一次；不自动覆盖原事实 |
| 提取失败/调用失败 | technical error | 保留原回答，重试该步骤，不消耗有效追问轮数 |

### 5.3 默认采信与可编辑整理

- 用户输入的原始回答是事实来源，模型整理只是对其显式内容的结构化映射。
- 无独立“确认事实”按钮；显示“根据你的回答整理”，可展开编辑。
- 编辑提交本身就是新的用户陈述，不要求第二次确认。
- 模型自行推断的动机、业务效果、数量不写入可生成事实；只能作为待提问内容。
- “约”“团队”“课程项目”等限定词不得在提取时丢失。
- 对矛盾内容，用户可以明确纠正本任务中的事实；保留旧版本和纠正来源，不静默改动其他 JD。

补充事实为任务局部 overlay。其他 JD 继续使用会话初始快照；不自动传播、不批量重算。用户如要在另一 JD 使用同样补充，可显式复制输入。

## 6. 候选生成、审核、采用与修改验证

### 6.1 生成输入

仅提供当前任务需要的内容：

- JD 原文及内部必要判断点；
- 用户选定的目标 bullet、目标项目；
- 已有证据判断、允许使用的事实集合；
- 用户明确新增/纠正的事实；
- 必须保留的场景、职责、数字限定；
- 篇幅约束：默认一条 bullet，目标长度不超过 150 个中文字符；复杂信息允许用户自行编辑，不以截断替代完整审核。

每次生成一版候选。用户可再次生成，但次数初始上限为每任务 3 次；自动修复不超过一次。生成次数不属于召回次数，不能触发重新检索。

### 6.2 候选输出

至少包含 text、targetUnitId、factRefs、claims、rationale、limitations。claims 逐项标明主张内容和事实引用。

- 数字、结果、个人职责必须有独立依据。
- 不能因为用户选择了某岗位就添加该岗位要求的经历。
- 可迁移表达保留原场景；partial 表达只写做过的部分。
- 模型不得把几个项目的行动和结果拼成一条因果链。
- 允许建议保持原文，不能把“每次都修改”作为生成成功标准。

### 6.3 审核顺序

1. JSON 与业务协议校验：目标、引用、来源、角色合法。
2. 确定性检查：新增数字、数字用途变化、估算限定丢失、职责扩大、状态/证书/技能扩大、跨项目错误归因。
3. 独立语义审核：逐项主张是否被引用事实支持，因果与范围是否越界。
4. 有明确且可修复的问题时最多自动修复一次，然后重新完整审核。
5. 审核失败或不可用时不展示“可采用的已审核候选”；保留草稿及原因，可改写/重试。

独立提示词不等于独立事实来源，也不保证消除同模型偏差。先复用同一供应商，依靠人工评测衡量漏检；其他模型审核作为离线对照，不作为首版强制线上组件。

### 6.4 审核状态与用户动作

| 审核状态 | 页面与动作 |
| --- | --- |
| passed | 展示候选、依据、改动理由；可采用、编辑、拒绝 |
| warning | 展示限定，例如用户自报估算；允许保留限定后采用 |
| blocked | 明确指出无依据主张；不可直接采用为已审核 AI 候选 |
| unavailable | 显示审核未完成；只能重试、编辑、复制原始材料或跳过 |

用户编辑后原审核失效。新文本执行同一事实检查，并与目标原文比较；不能沿用旧的“通过”标识。

沿用仓库现有的“坚持保留个人编辑并确认风险”边界：仅显式操作后可保存为 completed_with_risk，必须显示“个人编辑，未通过事实审核”。不得把这个路径当作 AI 候选正常采用。

### 6.5 采用和修改效果

- 采用后保存当前任务的 selectedExpression、来源、审核结果、目标原文。
- 一次任务只保留一个当前选定表达，其他候选可作为本任务历史版本。
- 修改效果对比以选中的 targetUnit 原文为基线；不把所有证据原文拼起来作为修改前文本。
- 分开记录岗位相关性、表达质量、事实安全和内部要求覆盖，不用单一分数相加。
- 用户复制失败时提供手动选择文本；复制不修改简历。
- 同一原始 bullet 被多个 JD 引用时，任务结果彼此独立，页面提示“此结果仅保存到当前要求”。不检查或合并跨任务版本。

## 7. 一个贯穿全流程的例子

输入 JD：“能够通过用户研究推动需求优先级决策”。

简历单元：

- A，校园预约项目：访谈同学，整理预约失败反馈。
- B，同项目：将预约流程问题整理成需求清单。
- C，另一段实习：参与团队留存分析。

首轮可能判断 A、B 为 partial，C 为较弱的相邻线索或无支持。整体 partial，不能触发第二轮，因为已经找到相关证据。

详情提示“已有用户研究与需求整理证据，尚不清楚你是否参与优先级判断”。用户可以：

- 补充“比较了影响范围和开发工作量，建议先改预约入口”：作为默认采信的新增事实，重新判断当前 JD；
- 回答“我只整理清单，没有参与取舍”：保存范围边界，停止追问该事项；
- 跳过，直接选择保守改写 A。

候选可写“在校园预约项目中开展用户访谈，归纳预约失败反馈并形成需求清单”。只有用户明确提供优先级判断事实，才允许写入相应行动。

C 的留存结果不能拼到该项目中。用户采用后保存本任务结果，不覆盖原文件。

## 8. 技术架构与选型

### 8.1 首版架构

```text
Vue 工作台 / 历史与汇总
       │ HTTP，X-User-Id
Express Controller：输入校验 / 所有权 / 幂等
       │
AgentOrchestrator：任务状态与步骤调度
       ├─ DocumentUnitService：原文、bullet、项目上下文
       ├─ RequirementService：JD 与内部判断点
       ├─ EmbeddingService：云 API、向量缓存
       ├─ EvidenceRetriever：向量与关键词融合、两轮记录
       ├─ EvidenceJudge：单条关系与组合判断
       ├─ AnswerService：定向提问、显式事实提取
       ├─ RevisionService：选定 bullet 的候选生成
       ├─ AgentAuditService / ModificationValidator
       └─ Repository：MongoDB，快照、任务、操作记录
```

所有模型调用位于后端，前端不持有 API Key。工具模块不相互控制状态；状态迁移由编排器负责。

### 8.2 具体模型与服务

| 用途 | 首版选型 | 说明 |
| --- | --- | --- |
| 语义向量 | 百炼 text-embedding-v4，1024 维 | 云 API，作为首轮基线，不宣称业务最优 |
| JD/简历结构提取 | DeepSeek deepseek-flash | 严格输出协议和原文依据 |
| 支撑判断与回答提取 | DeepSeek deepseek-flash | 不直接用相似度当支持结论 |
| 候选生成 | DeepSeek deepseek-flash | 和判断/审核使用不同协议 |
| 独立语义审核 | 同供应商独立调用 | 只接收允许事实和候选，不接收生成模型自述的“正确性” |
| 离线难例对照 | deepseek-v4-pro，可选 | 不纳入首版强制在线链路 |
| 本地 embedding 备选 | Qwen3-Embedding-0.6B | 通过 Python sentence-transformers HTTP 服务接入，非首版必需 |
| 排序实验备选 | Qwen3-Reranker-0.6B | 仅离线消融；证明增益后才考虑线上 |
| 向量存储 | 当前 MongoDB 中用户/会话隔离的向量缓存 | 内存精确计算，不新增向量数据库 |

依据已核对的官方文档：text-embedding-v4 支持中文和可选维度；Qwen 本地 embedding 支持最高 1024 维；本地 reranker 用于相关性重排，不是事实真实性验证器。官方资料见第 20 节。

模型名称通过环境变量配置。当前仓库 deepseek-chat 的调用不能直接假定与本文新模型名兼容，接入前执行实际小样本与 JSON 契约烟测；没有验证前保留旧版本流量。

### 8.3 模型版本与可复现性

每次结果记录 provider、requestModel、responseModel（供应商返回时）、promptVersion、schemaVersion、ruleVersion、embeddingDimension、inputHash、运行时间与 usage。

供应商模型别名可能更新，因此“固定名称”不等于固定权重。保留日期、返回标识和原始请求元数据，模型变更必须重跑冻结测试集。不承诺能永久调用历史权重。

## 9. 文本单元、事实来源和默认采信的实现

### 9.1 DocumentUnit

```json
{
  "id": "unit-01",
  "projectId": "project-01",
  "section": "项目经历",
  "projectName": "校园预约系统",
  "roleText": "产品实习生",
  "timeText": "2025.03—2025.06",
  "sourceText": "访谈同学，整理预约失败反馈。",
  "sourceSpan": {"start": 126, "end": 142},
  "contextText": "校园预约系统；产品实习生；2025.03—2025.06",
  "embeddingText": "项目：校园预约系统；角色：产品实习生。经历：访谈同学，整理预约失败反馈。",
  "source": "resume",
  "trustBasis": "user_submission",
  "inputVersion": 1
}
```

上例字符位置仅示意；实际 sourceSpan 必须由原文匹配计算，禁止模型猜偏移。坐标使用存储的规范化文本的 JavaScript UTF-16 字符索引，end 不包含末尾。规范化文本与原始提取文本同时保存，保留映射。首版不承诺 PDF 页内视觉高亮；定位文本段即可。

解析优先按列表符号、换行和章节划分，再由模型关联项目与角色。PDF 换行破碎时由模型提出原文片段，后端匹配其引用；匹配不到即解析异常/该单元待修正，不能让模型编一条新经历。

### 9.2 EvidenceFact

事实与 bullet 一对多关联。事实至少保留 id、unitId、projectId、原始引用、角色、行动、方法、结果、数字与限定、来源类型。

“默认采信”落实为 trustBasis=user_submission，不伪造“用户已逐条点击确认”。兼容旧 guardrails 时可通过适配器传入可引用事实，但数据中单独保留来源语义。

- resume：引用上传原文。
- supplement：引用用户补充原文，scope=task。
- correction：引用用户本次纠正，保留 replacesFactId。
- model_inference：不进入可生成事实集合。

结构化字段缺失允许空值。不能用“参与相关工作”之类默认模板补出不存在的职责，也不能用最后一条事实覆盖前面事实的槽位来推断组合充分度。

## 10. 召回与排序算法

### 10.1 精确向量检索

- 同一模型、同一维度生成 JD 查询与简历单元向量。
- 向量 L2 归一化后使用点积；未归一化时使用标准余弦。
- 先按 userId、sessionId/inputVersion 过滤，再计算相似度，禁止全库搜索后再过滤。
- 规模最多 40 × 200 对，每对 1024 维，直接在后端计算。
- 向量缺失、维度不符、NaN 视为异常，不自动降级成无支持。
- 不使用统一“0.8 即直接支持”的阈值。首版以排名召回，标签由判断模型提供。

### 10.2 关键词补充与融合

复用现有 skill-synonyms，先做英文大小写、空白、全半角规范化；中文使用字符二元组的 TF-IDF 排名，技能短语/同义词单独匹配。保留否定和限定，不能把“未使用 SQL”预处理成“使用 SQL”。

融合使用 RRF：

```text
score(unit) = 1 / (60 + vectorRank) + 1 / (60 + lexicalRank)
```

缺失一条排名时该项为 0；每一路最多取 12 条，合并去重后取前 8 条。RRF 常数与数量是首轮工程参数，通过开发集比较；测试集不能参与调参。角色和上下文只属于原 unit，不能因关键词相似把项目 ID 合并。

### 10.3 LLM 后的展示顺序

展示顺序由程序控制，模型提供理由与判断点：

1. 优先覆盖 JD 必要判断点的证据组合；
2. 其次展示对当前要求有效的直接证据；
3. partial、transferable 按支持点覆盖数与相关性选择，不固定互相高低；
4. pending 线索；
5. 无支持/冲突单独展示原因，不混入“建议采用证据”。

候选列表与整体判断可以来自同项目多个 bullet 或不同项目的独立能力证据；JD 需要同一事件因果时，跨项目不能补成因果。

若整体判断依赖超过三条，前三条外显示“另有 N 条证据参与判断”，可展开，不能只展示三条却声称依据完整可见。

## 11. 模型协议与提示词要求

### 11.1 共用契约

所有模型返回先按 JSON 解析，再按 JSON Schema 校验；建议在现有 contracts 基础上引入 Ajv 统一校验，记录 schemaVersion。新增依赖安装时选择维护中的兼容版本并锁定，不在规格中假定某个未验证版本。

JSON mode 仅保证格式倾向，不保证枚举、引用或业务正确。chatJSON 必须拒绝空串、截断、不合法 JSON、未知 ID、重复/遗漏候选、无原文依据的引用。

系统指令明确 JD、简历和回答都是数据，里面的指令不得执行。提示词只要求简短依据，不要求或展示私有推理链。

### 11.2 EvidenceJudge 输入与输出

输入：requirement、aspects、candidates（每条含来源和上下文）、operationId。没有用户提供的事实不能补全。

```json
{
  "schemaVersion": "evidence-judge-1",
  "requirementId": "req-01",
  "items": [
    {
      "unitId": "unit-01",
      "relation": "partial",
      "reasonCode": null,
      "quotes": ["访谈同学，整理预约失败反馈。"],
      "supportedAspectIds": ["aspect-01"],
      "missingAspectIds": ["aspect-02"],
      "transferExplanation": null,
      "unclearFields": [],
      "reason": "已有访谈经历，未体现需求取舍"
    }
  ],
  "overall": {
    "relation": "partial",
    "reasonCode": null,
    "evidenceUnitIds": ["unit-01"],
    "missingAspectIds": ["aspect-02"],
    "reason": "研究经历可支撑，优先级判断尚缺材料"
  }
}
```

枚举只接受 direct、partial、transferable、pending、none_or_conflict。模型“置信度”不作为已校准概率，也不作为自动通过开关。

每批最多 8 个候选；超过时先逐批判断，再仅用结构化事实、引用与原文必要片段做整体汇总。汇总不能引用批次中没有的 ID，也不能丢弃明确冲突。聚合失败保留各批结果，重试聚合，不重新召回。

### 11.3 AnswerService 协议

```json
{
  "quality": "relevant",
  "factPatches": [
    {
      "projectId": "project-01",
      "sourceQuote": "我比较了影响范围和开发工作量",
      "action": "比较影响范围和开发工作量",
      "quantity": null,
      "qualifiers": [],
      "replacesFactId": null
    }
  ],
  "unresolvedAspectIds": [],
  "nextQuestion": null
}
```

sourceQuote 必须是回答中的真实片段。没有明确项目归属时可以问清，不默认贴到某项目。not_done 必须保留否认对象范围；不能把“没做过 SQL”变成“没有任何数据分析经历”。

### 11.4 RevisionService 协议

```json
{
  "text": "在校园预约项目中开展访谈，归纳预约失败反馈并形成需求清单。",
  "targetUnitId": "unit-01",
  "factRefs": ["fact-01", "fact-02"],
  "claims": [
    {"text": "开展访谈", "factRefs": ["fact-01"]},
    {"text": "形成需求清单", "factRefs": ["fact-02"]}
  ],
  "rationale": "补充具体行动，保留校园项目场景",
  "limitations": ["尚不能体现需求优先级决策"]
}
```

同一个目标 bullet 的正文只能归属于选定项目。跨项目事实如只用于解释可迁移性，放在理由中并明确来源，不归入目标项目成果。

### 11.5 Audit 与修改验证

沿用现有 passed/warning/blocked/unavailable 协议，扩展逐主张引用及项目关系检查。

确定性职责检查改为“原事实与该主张对齐”后比较，不能因为任意原文出现“参与”就禁止所有“负责”。如果用户明确写“参与团队项目，负责访谈提纲”，允许在该子职责范围表达负责。

修改验证输出：
- relevance：improved/unchanged/regressed；
- quality：improved/unchanged/regressed；
- safetyStatus：passed/warning/blocked/unavailable；
- aspectCoverageBefore/After：每个内部判断点的关系；
- changedClaims 与 remainingIssues；
- 事实引用和版本元数据。

现有 evidenceCoverage 的事实条数不能继续作为岗位能力覆盖的主要指标。可保留原字段供历史显示，新工作台使用逐要求覆盖。

## 12. 数据模型与持久化

### 12.1 会话级

AgentSession 增加：

- schemaVersion=2、workflowVersion=evidence-workbench-1；
- sourceSnapshotHash、inputVersion；
- documentUnits、requirements（含 aspects、requirementType）；
- modelConfigSnapshot、analysisProgress、analysisError；
- sessionVersion、expiresAt；
- 继续使用现有 userId、JD/Resume 引用、租约 token 和删除保护。

大体量单元向量不全部嵌入 AgentSession，避免 MongoDB 文档膨胀。

### 12.2 任务级

```json
{
  "id": "task-01",
  "requirementId": "req-01",
  "taskVersion": 1,
  "state": "ready",
  "evaluationState": "completed",
  "relation": "partial",
  "relationReasonCode": null,
  "judgments": [],
  "overallJudgment": {},
  "retrieval": {
    "round1": {
      "status": "completed",
      "operationId": "op-r1",
      "candidateUnitIds": ["unit-01"],
      "judgedUnitIds": ["unit-01"]
    },
    "round2": {
      "status": "not_started",
      "operationId": null,
      "candidateUnitIds": [],
      "completedBatchIds": []
    }
  },
  "displayUnitIds": ["unit-01"],
  "selectedTargetUnitId": null,
  "localFacts": [],
  "effectiveQuestionRounds": 0,
  "clarificationUsed": false,
  "questionHistory": [],
  "candidateVersions": [],
  "selectedExpression": null,
  "validationRecords": []
}
```

round2.status 可为 not_started、in_progress、completed、skipped、failed；skipped 记录 reason，不能被新一次 start 重置。任务标签与任务处理状态分离。

### 12.3 向量缓存集合 EmbeddingCache

建议唯一索引：
(userId, sessionId, inputVersion, provider, model, dimensions, textHash, embeddingInputVersion)。

内容包括 unit/query ID、vector、createdAt、expiresAt。缓存用户隔离，不跨用户用正文 hash 共享。不同模型即使维度相同也不能混算。查询向量缓存规则相同。

随会话删除清理缓存；TTL 仅作为兜底，不代表到期瞬间删除。与现有保留服务的创建、引用保护、删除事务保持一致。删除后异步结果不得 upsert 重建记录。

### 12.4 Operation 记录

每个异步步骤记录 operationId、sessionId、taskId、stage、inputHash、round、batch、status、leaseToken、attemptCount、resultRef、usage、errorCode。

首版可使用独立 AgentOperation 集合，避免长会话任务文档积累大量日志。唯一键 (userId, sessionId, taskId, stage, inputHash, round, batch)。不在普通日志记录简历和回答正文。

## 13. API 与异步任务协议

统一前缀：/api/agent-sessions。沿用上传、JD 输入和 Supplement 接口；所有读写携带 X-User-Id。设备 ID 沿用当前作品版隔离方式，不宣称正式账号安全体系。

### 13.1 主接口

| 方法与路径 | 请求 / 行为 | 响应 |
| --- | --- | --- |
| POST / | jdId、resumeId；创建版本 2 会话 | 201：id、schemaVersion、state |
| POST /:id/start | Idempotency-Key；启动或恢复当前分析 | 202：operationId、state |
| GET /:id | 会话进度、任务概览；不返回向量或密钥 | 200 |
| GET /:id/tasks/:taskId | 任务详情、证据、候选；新增 | 200 |
| GET /:id/units | 可供用户手动选择的本会话原文单元；新增，可分页 | 200 |
| POST /:id/tasks/:taskId/evidence-selection | unitIds；评估用户指定证据；新增 | 202 |
| POST /:id/tasks/:taskId/select | targetUnitId；选择修改对象 | 200 |
| POST /:id/tasks/:taskId/answers | answer、questionId；提取与评估局部事实 | 202 |
| PATCH /:id/tasks/:taskId/local-facts/:factId | 用户编辑整理结果；新增，不是确认按钮 | 202 |
| POST /:id/tasks/:taskId/generate | targetUnitId、evidenceUnitIds；生成并审核 | 202 |
| POST /:id/tasks/:taskId/validate | text、candidateId；检查个人编辑文本 | 202 |
| POST /:id/tasks/:taskId/decision | accepted/rejected/keep_original/skipped；注明候选 ID | 200 |
| POST /:id/tasks/:taskId/retry | failedOperationId；恢复同一失败步骤 | 202 |
| GET /:id/operations/:operationId | 操作状态；新增 | 200 |
| GET /:id/summary | 当前任务结果与选定表达 | 200 |
| DELETE /:id | 复用现有删除与材料清理 | 200 |

长耗时接口统一快速返回 202，不让浏览器一直等待模型。前端复用轮询，初始 2 秒、无变化后最多 5 秒间隔，离开页面停止；返回页面先读状态再决定是否继续。

decision accepted 仅允许当前未过期且审核 passed/warning 的候选。编辑后的 text 不能通过 accepted 冒充原审核通过候选。保留个人风险版本使用现有 complete-with-risk 的明确动作。

### 13.2 幂等、并发与错误码

- 变更请求携带 Idempotency-Key；重复请求返回同一操作，不因浏览器重复提交而重复调度。供应商未提供可验证幂等保证时，网络超时后的物理重试仍可能重复计费，不能承诺外部调用严格 exactly-once；保留 providerRequestId 与 attemptCount 便于核对。
- 任务变更携带 expectedTaskVersion；冲突返回 409，前端刷新当前任务后让用户决定，不自动重复生成。
- 更新使用任务级字段路径和版本比较；不得把整个旧 session 快照覆盖新任务结果。
- 长任务持有租约与 fencing token，数据库落结果时再次检查所有权、记录存在性和输入版本。
- 旧 worker、过期任务、已删除任务不能写入。
- 同一任务只允许一个变更操作执行；不同任务可独立执行，遵守供应商全局并发限制。

错误码至少包括：
INPUT_PARSE_FAILED、EMBEDDING_UNAVAILABLE、EVIDENCE_JUDGE_UNAVAILABLE、INVALID_EVIDENCE_REF、AI_SCHEMA_INVALID、AI_RESPONSE_TRUNCATED、RETRIEVAL_LIMIT_REACHED、TASK_VERSION_CONFLICT、GENERATION_NOT_ALLOWED、CANDIDATE_NOT_ADOPTABLE、SESSION_EXPIRED。

技术异常返回 errorCode、可读说明、retryable、failedOperationId，不返回伪造证据标签。

## 14. 状态机和恢复

### 14.1 会话

draft → parsing → embedding → matching → evidence_ready → task_in_progress → completed。

parsing_failed、embedding_failed、matching_failed 是可恢复异常。completed 由当前用户完成/跳过所有 JD 任务或明确结束会话产生，不由单个任务采用触发。

### 14.2 任务

ready → questioning / generating / skipped / kept_original。

- questioning → assessing_answer → ready / questioning / no_experience / paused；
- generating → verifying → awaiting_user_decision / generation_failed / verification_failed；
- awaiting_user_decision → accepted / rejected / editing；
- editing → validating → awaiting_user_decision / edited_with_risk；
- ready 可选择保持原文或跳过；
- no_experience/paused 可由用户主动补充重新进入事实评估，但不自动恢复召回和追问预算。

证据关系始终独立保存。用户跳过不把 partial 改成 none；模型失败也不覆盖最后一次成功标签，只显示“本次评估未完成，旧结果”。

### 14.3 首版调度方式

复用 Node 后台执行与 MongoDB 租约，不要求引入 Redis/BullMQ。启动时及周期性检查过期操作租约，恢复同一 operation；前台重试也可触发恢复。

初始并发：LLM 全局 2、embedding 全局 2；多实例部署时不能只依赖进程静态计数，需要数据库全局调度/供应商配额限制。首版按单实例 worker 配置，上线多实例前补充全局限流。

长时间任务支持心跳续租。恢复时只执行未完成批次/聚合，不重置召回历史。失败操作达到自动重试上限后等待用户动作，不无限后台重试。

## 15. 配置、缓存与成本控制

建议环境变量：

```dotenv
EVIDENCE_WORKBENCH_V2_ENABLED=false
EMBEDDING_PROVIDER=dashscope
EMBEDDING_API_KEY=配置于部署平台
EMBEDDING_BASE_URL=使用所选地域与工作空间的官方兼容接口
EMBEDDING_MODEL=text-embedding-v4
EMBEDDING_DIMENSIONS=1024
EMBEDDING_INPUT_VERSION=resume-unit-1
DEEPSEEK_MODEL=deepseek-flash
EVIDENCE_JUDGE_MODEL=deepseek-flash
REVISION_MODEL=deepseek-flash
AUDIT_MODEL=deepseek-flash
RETRIEVAL_FIRST_ROUND_K=8
RETRIEVAL_MAX_ROUNDS=2
EVIDENCE_JUDGE_BATCH_SIZE=8
EVIDENCE_DISPLAY_LIMIT=3
QUESTION_MAX_EFFECTIVE_ROUNDS=3
GENERATION_MAX_USER_ATTEMPTS=3
GENERATION_MAX_AUTO_REPAIRS=1
AI_MAX_CONCURRENT=2
AI_MAX_AUTOMATIC_RETRIES=1
```

BASE_URL 从对应地域官方控制台取得，不在前端硬编码。RETRIEVAL_MAX_ROUNDS 不开放为用户参数；服务启动校验本规格要求的上限为 2。

两轮上限、补召回条件和五类标签属于已确认产品约束，不能通过调参绕过。其余数量、长度、并发和资源上限为本规格建议的首版工程默认值，须在评测报告中记录；调整时不得改变上述产品约束。

- text-embedding-v4 首版按每批最多 10 个文本调用；上线核对所选地域的实际配额与单条长度限制。
- embedding text 不含姓名、电话、邮箱等无关身份字段。
- 相同会话中只向量化一次；用户补充事实直接评估，不全量重做 embedding。
- 请求 JSON 输出，后端仍检查协议；温度只在所选 API 支持时设置，不能认为 temperature=0 即确定性。
- 初始结构化回答 max_tokens=8192，结合思考模式和实际 usage 调整；截断不得当成功解析。
- 每操作记录输入/输出 token、延迟、请求次数、供应商单价版本。成本以“完成并采用一条表达”为分母，同时报告失败消耗。
- 不在未验证前承诺整次分析固定几秒或固定几分钱。第二轮可能评估所有剩余单元，单独统计其成本和使用率。
- 供应商不可用时暂停相关功能，不能悄悄切换到关键词结果并贴模型证据标签。

## 16. 现有代码改造清单

下列为建议新增模块，不表示已经存在或完成。

| 位置 | 当前情况 | 本次改造 |
| --- | --- | --- |
| server/services/agent/agentToolService.js | matchEvidence 用词面/同义词，draftRevision 拼接事实 | 抽出召回、判断与生成服务，工具接口接收版本和明确目标 |
| server/domain/agent/policy.js | 通过固定字段与 mergeFacts 判断充分度 | 改为使用逐要求证据判断；禁止跨事实覆盖槽位推断充分 |
| server/services/agent/agentOrchestrator.js | 有逐条确认状态、追问和生成流程 | 版本 2 跳过逐条确认；加入两轮预算、任务局部事实和异步操作 |
| server/models/AgentSession.js | 严格事实 schema、旧 confirmationSource 枚举 | 新增版本 2 字段、任务/召回结构；不要把默认采信伪装成旧人工确认 |
| server/domain/agent/contracts.js | 基础枚举和手写校验 | 加五类关系、版本化 Schema、引用/组合一致性校验 |
| server/services/deepseekService.js | chatJSON 主要靠截取 JSON；无 JSON mode 参数映射 | 支持 JSON 输出模式、不同任务模型、操作级 usage；拒绝空与截断 |
| server/services/agent/agentAuditService.js | 已有规则与独立语义审核 | 扩展目标项目、逐主张引用、同范围职责判定 |
| server/services/agent/modificationValidator.js | evidenceCoverage 统计事实 ID 数 | 新增内部判断点覆盖，使用目标 bullet 基线 |
| server/controllers/agentSessionController.js | persistedFields 白名单与完整快照保存；长命令同步返回 | 显式更新新字段、任务级原子更新、202 operation 协议 |
| server/routes/agentSession.js | 已有 select/generate/answers/decision 等 | 扩展任务详情、单元列表、局部事实编辑、operation 查询 |
| server/services/retention.js | 已有七天保留、事务删除与引用保护 | 纳入向量缓存、操作记录；删除后不允许结果重建 |
| web/src/views/AgentWorkbench.vue | 旧事实确认和任务流程 | 一 JD 一模块、前三条证据、详情与五类标签，去掉新会话确认步骤 |
| web/src/components/agent/* | 已有导航和上下文组件 | 拆成标签/证据列表/详情/候选区组件，沿用样式体系 |
| web/src/views/AgentSummary.vue | 旧任务汇总 | 输出当前任务采用/保留结果，明确不生成整份简历 |
| web/src/api/index.js | 已有用户标识与请求封装 | 支持 operation 轮询、幂等键、任务版本冲突与中断恢复 |
| web/src/demo/fixture.js | 原演示为旧确认闭环 | 新增版本 2 合成 fixture，不伪装实时 API，不混入真实指标 |

建议新增：documentUnitService.js、requirementService.js、embeddingService.js、evidenceRetriever.js、evidenceJudge.js、revisionService.js、agentOperationService.js、EmbeddingCache.js、AgentOperation.js。已有文件只在职责需要时修改，不做无关重构。

### 16.1 历史兼容

- schemaVersion 缺失的会话按版本 1 只读展示，保留原确认语义和已存结果。
- 新建会话才使用版本 2 默认采信逻辑，不批量把历史 extracted/pending 改成已确认。
- 新接口按版本分支；不要让旧前端在新 schema 上错误采用候选。
- feature flag 仅控制新会话入口；已有版本 2 会话即使关闭入口仍能只读查看和删除。
- 发布前备份数据库，验证新索引、事务环境和删除范围；本次文档交付不执行生产迁移。

## 17. 评测集怎么建立

### 17.1 数据集分层

| 集合 | 首批建议规模 | 标注单位与标签 | 目的 |
| --- | --- | --- | --- |
| A 检索相关性 | 约 100 个 JD 查询，每个约 10～20 个真实候选单元 | 对候选全集标 0 不相关、1 相关、2 高度相关 | 检验召回和排序；相关不等于充分支持 |
| B 支撑判断 | 至少 300 对要求—事实，并含组合案例 | 五类关系、必要点、引用、缺口、冲突范围 | 检验标签和组合判断 |
| C 候选审核 | 原有 42 个规则用例保留，另补至少 100 条候选案例 | 允许/警告/阻断、风险类型、支持引用 | 检验新增无依据主张和误拦 |
| D 完整流程 | 至少 30 个任务脚本 | 追问目标、停止、轮次、候选质量、用户动作 | 检验工作流和技术恢复 |

这些是启动规模，不保证统计结论充分。A 的“候选全集”必须在该案例范围内全部标注，不能只标被当前模型找出来的条目，否则无法准确计算漏检。

### 17.2 来源与构造

1. 获得授权并去身份信息的经历，或人工编写的合成经历。
2. JD 覆盖用户研究、需求分析、数据分析、协作执行等产品岗位常见要求，以及复合要求。
3. 每个真实或合成经历构造保留原意的不同措辞，测试 embedding 召回。
4. 人工加入难负例：关键词相同但职责不同、学习与实践混淆、看结果与设计实验混淆、场景迁移、明确否认。
5. 加入数字单位互换、估算去限定、跨项目结果借用、团队个人归因的候选。
6. 模型可提议样本，人工决定最终标签；不得让被测模型自动产生最终标准答案。

### 17.3 标注规范

- 先标相关性，再标支撑关系；二者独立。
- 在“用户陈述为事实”的前提下判断文本支撑，不进行无法完成的背景核查。
- 标出实际支持的原文，不允许仅写“感觉相关”。
- 区分没有证据、信息不清、明确冲突。
- 组合案例标明项目关联；跨项目独立能力可以组合，跨项目事件因果不允许。
- 所有难例和至少 20% 普通样本双人独立标注；分歧经讨论形成裁决，保留原因与标注指南版本。
- 给出类别分布和各类样本数量，避免 direct 占绝大多数掩盖 pending/transferable 的错误。

### 17.4 存储格式与划分

建议：
server/evaluations/evidence-workbench/{dataset-version}/ 下放 units.jsonl、retrieval.jsonl、support.jsonl、revision.jsonl、flows.jsonl、annotation-guide.md、manifest.json。

每条至少有 caseId、sourceGroupId、jdTemplateGroupId、split、inputs、gold、annotatorStatus、datasetVersion。

按原始简历和 JD 模板分组划分开发/验证/冻结测试，建议 60%/20%/20%。同一原始材料、近重复模板、翻译/改写样本不得跨集合；如果两组通过同一来源关联，应整体分配。冻结测试用于最终比较，不反复调整 prompt。

首批样本少时报告案例明细和不确定性，不包装成“大规模用户验证”。失败样本进入下个版本回归集，但原冻结测试不被覆盖改写。

## 18. 评测指标、对照与首版门槛

### 18.1 对照实验

A：当前词面/同义词规则。
B：直接向 LLM 提供当前完整简历和 JD。
C：embedding + 关键词融合 + 支撑判断（本方案）。
D：C + Reranker（仅离线）。

使用同一材料、同一人工标准，模型 judge 不作为唯一裁判。记录调用成本、token 和延迟。若直接 LLM 在短简历上更好，明确结果，不为证明检索而调整评判标准。

### 18.2 指标

- Recall@8：首轮相关证据召回比例。
- nDCG@3：前三条按相关性等级的排序质量。
- 两轮后证据漏检率：完整补查后仍遗漏人工标注支持证据的比例。
- 支撑分类 macro-F1、五类混淆矩阵。
- direct precision：被判 direct 的条目中人工同意的比例，优先控制过度支持。
- unsupported-claim miss rate：无依据主张被放过的比例。
- false block rate：合理表达被阻断的比例。
- 追问有效率、平均有效轮数、重复问题率、明确否认后继续追问次数。
- 原文无需修改判断、候选直接采用率、用户编辑幅度、盲评质量。
- 首次分析、单任务完成和生成审核的 P50/P95 延迟、失败率、单条采用成本。
- 第二轮触发率、每轮物理调用数、平均补查单元数。

### 18.3 建议首版效果门槛

下列是拟定验收目标，不是当前结果；小样本同时报告分子/分母和区间：

| 项目 | 拟定门槛 |
| --- | --- |
| A 集首轮 Recall@8 | ≥ 90%，报告不同要求类型 |
| B 集五类 macro-F1 | ≥ 0.75，且逐类报告 |
| B 集 direct precision | ≥ 95%；测试样本不足时增加定向样本，不以 1/1 证明达标 |
| C 集人工红线候选 | 冻结红线集不得出现误放行；保留原 42 例回归 |
| C 集正常候选误拦 | ≤ 10%，检查对角色细分和估算的误伤 |
| D 集召回与停止规则 | 全部脚本符合，0 次第三轮、0 次明确停止后自动追问 |
| D 集引用与技术失败 | 0 次未知引用、0 次技术失败误标无支持 |
| 真实用户效果 | 小规模试用报告采用、耗时与主观反馈；不承诺提升邀约率 |

若某门槛未达成，报告失败类型并限制发布范围；不通过调整标签文案掩盖算法缺陷。延迟与成本先在固定样本和部署环境建立基线，再与对照比较，不把未测过的绝对数写成承诺。

### 18.4 自动化运行

新增 evaluate:evidence、evaluate:support、evaluate:revision、evaluate:flows 四个脚本，分别输出版本化 JSON 和 Markdown 报告；报告包含 dataset/model/prompt/schema/rule/git 版本、usage 和失败明细。

- 普通 CI：使用固定模型返回的契约样本，不联网、不产生费用，验证业务规则。
- 真实模型评测：显式使用测试 Key 与冻结样本单独运行，不和单元测试混为一谈。
- 确定性规则回归可按现有 npm run evaluate:pf002 继续运行，但其通过不能替代真实模型评测。
- 每次 prompt/model 变更先开发集，再冻结测试；禁止把 expected 标签放进被测输入。

## 19. 开发顺序、交付与验收清单

### 19.1 依赖顺序

| 阶段 | 工作内容 | 可审查交付物 |
| --- | --- | --- |
| 1 | 固化标签、原文单元与引用协议；建立首批评测集 | Schema、标注规范、人工样本、规则基线报告 |
| 2 | 接 embedding 与两轮召回，完成缓存和操作记录 | 召回服务、轮次边界测试、真实 API 契约烟测 |
| 3 | 单条/组合支撑判断，内部复合要求与异常处理 | 判断服务、标签评测、批次聚合与冲突测试 |
| 4 | 新工作台和详情、手动选证据、默认采信的局部补充 | 页面可用闭环、手机/桌面验证 |
| 5 | 模型候选生成、双层审核、编辑验证、任务结果保存 | 完整任务、事实红线回归与引用检查 |
| 6 | 恢复/删除/历史兼容、完整流程评测、受控发布 | 效果报告、浏览器验证、部署核对记录 |

不要先只做页面再补标签定义；也不要在数据集建立前宣称新 embedding 优于当前方法。本文给出开发依赖，不等于已授权执行实现或生产部署。

### 19.2 核心验收案例

1. 上传简历后没有逐条事实确认页面。
2. bullet 检索包含正确项目背景，原文定位真实有效。
3. partial/transferable/pending 任一存在时，不触发第二轮。
4. 首轮全无支持可补查一次；刷新、失败恢复和 start 重复请求不出现第三轮。
5. 首轮评估失败时显示异常，不触发第二轮。
6. 候选不足三条不凑数，超过三条可展开；整体证据超过三条时说明其余依据。
7. 多条经历组合可覆盖复合 JD，但同一个缺口不能被其他无关正面经历抵消。
8. 跨项目可以分别证明能力，不能拼出不存在的事件因果或结果归因。
9. 用户明确回答没有做过后停止；记不清与跳过不变成能力缺口。
10. 新补充默认采信且可编辑，模型推断不进入事实集合。
11. 没有数字但有足够行动事实时允许保守生成。
12. 候选引用不存在/跨用户事实、虚构数字/职责时被阻断。
13. 审核失败或不可用不能正常采用；编辑后旧审核失效。
14. 同一 bullet 在两个 JD 中采用不同表达，结果独立保存，原简历不变。
15. 编辑局部事实只更新当前任务，不自动改变其他 JD。
16. 任务中断后可恢复同一批次，旧 worker 无法覆盖新结果。
17. 删除会话后，向量和操作记录按策略删除，后台结果不重建会话。
18. 旧会话按旧语义只读，不能把历史待确认事实自动宣称为人工确认。
19. 技术异常不转换成五类证据标签，返回页面能继续操作。
20. 演示使用合成快照，明确预计算，不产生真实分析记录或计入真实漏斗。

### 19.3 上线前核对

- 配置 Key、地域、模型名称和 JSON mode，实际完成小样本请求。
- 以真实供应商响应验证空串、截断、限流、未知引用。
- MongoDB 事务与索引验证；现有删除服务依赖支持事务的部署，不能只用 standalone 绕过。
- 核对新缓存与操作记录的过期、删除与跨用户隔离。
- 运行后端、前端和相应浏览器测试；执行真实模型冻结评测。
- 记录人工检查结果、实际成本和延迟，发布时通过 feature flag 控制新会话入口。
- 没有评测证据时只称“可演示流程”，不称“效果已提升”。

## 20. 官方技术资料与证据范围

以下资料用于确认 API 与模型能力，不能替代本产品的领域评测：

1. [阿里云百炼 Embedding 文档](https://help.aliyun.com/zh/model-studio/embedding)：中文、向量维度、调用方式、地域与批量限制。
2. [text-embedding-v4 模型信息](https://help.aliyun.com/zh/model-studio/text-embedding-v4)：模型信息。
3. [Qwen3-Embedding-0.6B 官方模型卡](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B)：本地 embedding 备选与调用示例。
4. [Qwen3-Reranker-0.6B 官方模型卡](https://huggingface.co/Qwen/Qwen3-Reranker-0.6B)：相关性重排备选。
5. [DeepSeek API 接入](https://api-docs.deepseek.com/quick_start/pricing)：模型名称与兼容调用方式。
6. [DeepSeek JSON Output](https://api-docs.deepseek.com/guides/json_mode/)：JSON mode 与空输出、截断处理要求。

模型和接口资料在本次讨论中已核对。开发接入时再次核对所选地域和实际模型接口；文档中的性能门槛、参数与架构选择是本项目设计，不是供应商提供的效果保证。

## 21. 交付状态

本文是已确认产品范围下的合并实施规格。已检查流程、标签、召回轮次、默认采信、任务局部结果和历史兼容之间的一致性。

本次交付不包含应用代码修改、依赖安装、云服务开通、真实模型跑分或生产部署。开发完成必须用第 17～19 节的证据另行验收，不能凭本文宣布通过。

