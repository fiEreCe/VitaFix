# 五类标签评测工具准备

> 使用 subagent-driven-development 执行；这份清单细化已授权方案中的独立工程准备，不替代 A—F 的人工退出条件。

**Goal:** 在等待阶段 A 的真实人工裁定时，完成不依赖标签内容的离线计分与来源隔离工具。

**Architecture:** 纯 Node.js 模块，不导入模型客户端，不读取密钥。案例与参考分离，测试默认拒绝解封；生产 judge 不变。以独立可手算数据测试分母、漏判及来源泄漏，不能把单测结果称作模型效果。

**Tech Stack:** CommonJS、node:test，无新依赖。

## 任务 1 指标和隔离契约 ✅ 已完成

- [x] 在 `server/evaluations/fiveLabel/core.test.js` 先写独立手算测试并运行，确认因实现缺失失败。
- [x] 实现 `server/evaluations/fiveLabel/metrics.js`：固定五类 Macro-F1、准确率及分子分母、direct precision/recall、非 direct 误升率、5×6 混淆表；技术失败及缺失预测计 invalid 且保留分母；无 direct 预测时 precision=null；重复或未知 caseId 拒收。
- [x] 实现 `server/evaluations/fiveLabel/contract.js`：检查必要字段、必要点唯一、来源 ID 跨分区关联与 sourceGroup 一致性；test/stress 访问必须显式请求解封并要求全部 user_confirmed 且真实确认记录齐备。
- [x] 模型输入用字段白名单，不向 prompt 传 caseId、split、参考或 originType。
- [x] 运行聚焦测试；验收后进行规格审查，再代码质量审查。

**完成时间：** 2026-11-22
**测试结果：** 12/12 通过

## 顺序和停止条件

本清单只覆盖离线工具准备。阶段 A 未完成时，不构造其余正式案例或固定最终语义规范；B 尚未完成，不运行 test/stress；最终冻结前不修改 B0 或声称候选提升。

人工审核期间可继续整理来源清单、保存快照、验证工具，不把没有回复视为标签同意。
