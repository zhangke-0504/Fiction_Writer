## ADDED Requirements

### Requirement: Trace chapter plan matches and disclosure without exposing manuscript text

Writer SHALL 通过本地脱敏诊断按 Run、工具调用、目标文档、适用修订和实际模型请求区分大纲取材方式、伏笔与词典阶段、准备、过滤、预算省略和派发。至少能分辨章节标记或链接、情节点、章号与唯一章名临时匹配、普通摘要、未命中、歧义或失效，以及可见线索、适用推进、计划回收、无可见分段或未到披露时机。编排和写章可选指南的派发仍独立核对。

仅实际交给传输层的输入 SHALL 计入相应请求的派发结果。重试按不同的实际请求标识记录，保留原调用和恢复关联。继续使用现有白名单、有界枚举、计数、允许的指纹与脱敏引用，不记录用户原文、章名、词典条目、秘密、工具参数、原始路径、配置、凭据或请求体。记录失败不影响原任务。缺少证据时不能推断没有派发，实际派发也不能证明模型采用或稿件提交。

#### Scenario: Distinguish a match from the content sent

- **WHEN** 本章规划成功定位，三项可选资料分别因未到披露点、卡片无法分段和预算不足被跳过
- **THEN** 可核对规划的匹配方式和各项跳过原因。仅实际装入且派发的部分具有对应出站证据，不能将隐藏、缺段和预算省略统一报为没有资料

#### Scenario: Explain a missing match without exposing the candidate

- **WHEN** 旧表章号与章名冲突，或当前章节只有已经失效的关联
- **THEN** 可区分冲突、失效与没有规划。没有整段兜底派发的虚假记录，日志不含候选内容、原始 ID、标题或秘密

#### Scenario: Account for cancellation, retries and actual saves

- **WHEN** 某次准备后在出站前取消，另一次写章从网络补发或分段恢复中完成并提交
- **THEN** 取消的准备没有对应的派发记录。每次实际交接按独立 `spanId` 与预算、来源及指南状态核对，按 `runId`、`callId` 与提交事件关联。多次交接不能算成多个已交付章节
