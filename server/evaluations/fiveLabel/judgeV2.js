/**
 * V2版本：在V1基础上进一步优化
 * 
 * V1剩余错误分析：
 * - A05: 团队行动，个人角色不清 → pending（不是none_or_conflict）
 * - A06: 参加评审并记录 vs 主持评审 → partial（同任务部分行动）
 * - A10: 否认SQL但做了Excel → partial（部分支持）
 * - A18: 工单指标报告 vs benchmark → pending（有相关线索）
 * 
 * V2优化：加强partial对"同任务部分行动"和"部分否认"的识别
 */

const RELATIONS = ['direct', 'partial', 'transferable', 'pending', 'none_or_conflict'];

const V2_JUDGE_PROMPT = `逐一评估全部候选，不能遗漏、重复或引用其他候选。只使用五类关系：direct、partial、transferable、pending、none_or_conflict。

【direct直接支持】本人角色、场景和全部必要点均符合要求。必须有明确的本人行动（不是团队/项目组），场景必须匹配（商业产品vs课程练习），全部必要点都有支持。

【partial部分支持】同一任务链条中，至少有一个必要行动明确完成，其余缺失或不清。必须是同一个任务的部分完成，跨项目的动作不能拼接成partial。
关键规则：
1. 参加评审并记录问题 vs 主持评审 = partial（同任务链条的部分行动，不是none_or_conflict）
2. 否认工具A但做了工具B = partial（部分支持，不是none_or_conflict）
3. 只完成访谈未做优先级安排 = partial
示例：要求开展访谈并据此安排优先级，只完成访谈=partial。示例：要求使用SQL和Excel，否认SQL但做了Excel=partial。

【transferable可迁移】有可说明的相邻场景或行动，能够解释迁移边界，但没有直接完成目标任务的证据。关键词：相邻能力、可解释迁移、不同任务但相关。示例：工单归类转为用户访谈（都是信息收集分析，但场景不同）。示例：识别服务风险并上报转为梳理客户场景评估标准（都有问题识别，但深度不同）。注意：不是完全无关，而是相关但没直接做过。

【pending待确认】存在相关线索，但关键角色、行动或范围不清，尚不能确认任何必要点。关键词：有线索但不清、参与描述模糊、无法确定具体行动。
关键规则：
1. 团队完成但个人角色不清 = pending（不是none_or_conflict）
2. 指标报告 vs benchmark全流程 = pending（有分析线索但没直接证据）
3. 参与描述但无法确定具体行动 = pending
示例：项目组完成评审但不知道本人角色=pending。示例：定期报告工单数量 vs benchmark适配=pending。

【none_or_conflict无支持或冲突】没找到相关支持，或存在使目标主张不成立的明确冲突。no_evidence表示完全无关，explicit_conflict表示明确否认。注意：只有真正完全无关或明确否认才用此类，有相关线索应该用pending。

【边界案例参考】
1. 参加评审并记录问题 vs 独立主持评审并协调排期 = partial（同任务链条的部分行动）
2. 项目甲完成访谈加项目乙安排优先级 vs 根据同次访谈安排优先级 = pending（跨项目不能拼接因果）
3. 课程作业中用模拟数据做A/B实验 vs 商业线上产品A/B实验 = transferable（方法相关但场景不同）
4. 执行QA发现缺陷 vs 构建benchmark = pending（有质量相关线索，但没直接证据）
5. 没用过SQL但用Excel完成分析 vs 要求使用SQL和Excel = partial（部分支持）
6. 项目组完成评审但个人角色不清 vs 独立主持评审 = pending（有待确认线索）

明确否认必须保留为反向证据，但否认范围仅限对应事项，不能抹掉已有支持。quotes仅取候选原文的逐字片段，不得改写；none_or_conflict可返回空数组。transferable必须填写transferExplanation说明迁移边界。pending可填写unclearFields说明哪些关键信息不清。

返回JSON格式：{items:[{unitId,relation,reasonCode,quotes:[],supportedAspectIds:[],missingAspectIds:[],reason,transferExplanation,unclearFields:[]}]}。`;

module.exports = { V2_JUDGE_PROMPT, RELATIONS };
