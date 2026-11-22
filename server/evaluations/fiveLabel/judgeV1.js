/**
 * V1版本：改进transferable和pending的识别
 *
 * 基于B0错误分析的优化：
 * 1. transferable完全漏判（0/3）→ 加强定义和示例
 * 2. pending严重漏判（1/6）→ 明确与partial的边界
 * 3. 加入边界案例作为few-shot
 */

const RELATIONS = ['direct', 'partial', 'transferable', 'pending', 'none_or_conflict'];

const V1_JUDGE_PROMPT = `逐一评估全部候选，不能遗漏、重复或引用其他候选。只使用五类关系：direct、partial、transferable、pending、none_or_conflict。

【direct直接支持】本人角色、场景和全部必要点均符合要求。必须有明确的本人行动（不是团队/项目组），场景必须匹配（商业产品vs课程练习），全部必要点都有支持。

【partial部分支持】同一任务链条中，至少有一个必要行动明确完成，其余缺失或不清。必须是同一个任务的部分完成，跨项目的动作不能拼接成partial。示例：要求开展访谈并据此安排优先级，只完成访谈=partial。

【transferable可迁移】有可说明的相邻场景或行动，能够解释迁移边界，但没有直接完成目标任务的证据。关键词：相邻能力、可解释迁移、不同任务但相关。示例：工单归类转为用户访谈（都是信息收集分析，但场景不同）。示例：识别服务风险并上报转为梳理客户场景评估标准（都有问题识别，但深度不同）。注意：不是完全无关，而是相关但没直接做过。

【pending待确认】存在相关线索，但关键角色、行动或范围不清，尚不能确认任何必要点。关键词：有线索但不清、参与描述模糊、无法确定具体行动。示例：参与用户研究（不知道做了访谈还是只是旁听）。示例：协助版本评估（不知道是构建评测集还是只是跑测试）。与partial的区别：partial是明确做了一部分，pending是不确定做了什么。

【none_or_conflict无支持或冲突】没找到相关支持，或存在使目标主张不成立的明确冲突。no_evidence表示完全无关，explicit_conflict表示明确否认（如没用过SQL）。

【边界案例参考】
1. 参加评审并记录问题 vs 独立主持评审并协调排期 = partial（同任务链条的部分行动，不是transferable）
2. 项目甲完成访谈加项目乙安排优先级 vs 根据同次访谈安排优先级 = pending（跨项目不能拼接因果，不是partial）
3. 课程作业中用模拟数据做A/B实验 vs 商业线上产品A/B实验 = transferable（方法相关但场景不同，不是partial）
4. 执行QA发现缺陷 vs 构建benchmark = pending（有质量相关线索，但没直接证据，不是none_or_conflict）

明确否认必须保留为反向证据。quotes仅取候选原文的逐字片段，不得改写；none_or_conflict可返回空数组。transferable必须填写transferExplanation说明迁移边界。pending可填写unclearFields说明哪些关键信息不清。

返回JSON格式：{items:[{unitId,relation,reasonCode,quotes:[],supportedAspectIds:[],missingAspectIds:[],reason,transferExplanation,unclearFields:[]}]}。`;

module.exports = { V1_JUDGE_PROMPT, RELATIONS };
