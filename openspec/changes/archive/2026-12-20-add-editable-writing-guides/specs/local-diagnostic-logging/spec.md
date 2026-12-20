## ADDED Requirements

### Requirement: Distinguish optional guide selection from dispatch

默认诊断 SHALL 能区分工作流 Skill 与可选指南，按 Run、适用的工具调用和实际模型请求标识关联选用、关闭、空白、不可用、预算跳过和随请求派发。新事件只允许五篇正文指南及 `outline-template` 的固定 ID、来源类别、指纹、有界估算和数量、状态枚举及既有安全关联。区分总开关关闭与单篇停用，关闭时不为诊断读取或计算指南正文指纹。旧版五类素材 ID 不作为当前模板派发的证据。不得记录指南正文、草稿、任意文件名与路径、完整提示、作品内容、模型回复或凭据。

只有请求实际交给传输层时 SHALL 记录该次随请求派发的篇目，区分首发与补发。读取、试装、编辑预估、短 Skill 已应用或工具成功不证明指南送达。派发不能证明供应商接收、模型遵循或稿件提交。

#### Scenario: Trace partial inclusion and a retry

- **WHEN** 某次写章只附加了一篇自定义指南，另有关闭、空白、不可用与预算跳过的篇目，且发生连接补发
- **THEN** 通过实际请求标识分别核对两次派发的一篇及其来源和指纹，跳过项原因可辨。记录不含原文，补发不产生重复业务提交

#### Scenario: Distinguish disabled and unsent attempts

- **WHEN** 总开关关闭后仍使用工作流 Skill，或预算试算后在出站前取消请求
- **THEN** 可区分总开关关闭和正常工作流派发，两种情形均无指南实际派发证据

#### Scenario: Trace one template from two eligible calls

- **WHEN** 同批既加载整书 Skill 又显式请求大纲模板，两个来源均有效，下一主请求实际发出且模板装得下
- **THEN** 该请求按实际 `spanId` 只有一条 `outline-template` 派发记录，可通过 `runId` 和有效的 `callId` 核对来源。后续写章请求没有该模板的派发记录。若原请求补发则按新的实际请求标识另记一次

#### Scenario: Distinguish a missing template from an omitted tool result

- **WHEN** 仅有的大纲读取被省略，或读取实际保留但模板单独停用、不可用或预算不足
- **THEN** 前者沿用工具省略记录，不产生模板派发记录。后者可按实际请求区分相应跳过原因，不记录模板正文，不把大纲读取或提交当作模板派发
