## ADDED Requirements

### Requirement: Allow a ten-minute total deadline for regular whole-book agent requests

按现有整书资格使用 `long-writing` 预算的常规主 Agent 请求 SHALL 使用自该出站链首次派发起 600 秒的单一绝对总时限；符合整书预算条件的完整指南正常首送使用同一时限。响应头、SSE 元数据、心跳或有效载荷 MUST NOT 重置总时限。适用的连接补发 SHALL 共享首次派发的绝对截止与原有派发额度；作者取消 SHALL 立即传递。常规整书请求 MUST NOT 因本变更新增响应头、首个有效载荷或空闲分阶段时限。已缩小的续接、控制续接、直接写章、核验和其它非整书常规请求 SHALL 沿用各自的时限策略。

#### Scenario: A complete reply after two minutes still arrives on time

- **WHEN** 支持的协议在一次适用的常规整书请求开始 120 秒后但 600 秒前返回完整有效的回复
- **THEN** Harness 不以旧时限终止此请求，按原路径处理完整回复；对未在 600 秒边界前完成的对照请求报告本地总时限 `timeout`，心跳和持续输出都不能延后截止

#### Scenario: Keep cancellation and other request deadlines intact

- **WHEN** 作者在适用的整书请求完成前取消，或 Harness 派发一个普通对话、缩小续接、控制续接、直接写章或核验请求
- **THEN** 取消按原路径终止且不续接；对照请求继续使用各自已有的总时限和适用阶段时限

### Requirement: Continue a locally timed-out whole-book agent round once from verified work

整书常规主 Agent 请求已经收到成功的 SSE 响应、随后达到明确的本地总时限，且失败逻辑轮尚未执行工具时，Harness SHALL 在当前 Run 有效整书范围、完整指南已经实际送达、可推进动作和剩余派发额度均成立时进入同一逻辑轮的逐项续接。已核对任务完整完成时 SHALL 从已核对状态收尾，不派发不必要动作。未完整终止的回复 MUST NOT 成为工具调用、已保存回复或写入依据。

本续接 SHALL 与输出触限、控制恢复和 Messages 坏参数恢复共享同轮一次应用层恢复机会，并计入既有实际派发总额；使用现有逐项续接预算、工具范围、提交与取消语义。没有可推进动作、必要输入无法装入、续接再次超时或失败、出现冲突或未取得进展时，SHALL 有界停止并保留已提交成果和实际终止原因。更换窗口 MUST NOT 为同一个无进展动作增加尝试。连接补发截止、普通断流或协议失败、供应商输出触限、其它请求时限和作者取消 SHALL 保持原分类和处理路径。

#### Scenario: A prior commit is not executed again after a timed-out stream

- **WHEN** 大纲已提交，随后的合资格逻辑轮收到 HTTP 200 和不完整工具增量并达到本地总时限，且有一项经核对的后续动作
- **THEN** 未完成调用不执行；Harness 在相同 Run 和逻辑轮只派发一次按现稿规划的缩小续接，不原样重发请求、不再次执行已提交的大纲调用，并且仅完整有效的一项动作可以继续

#### Scenario: Stop without a qualifying continuation

- **WHEN** 没有当前有效整书范围、指南未送达、无可推进的动作、额度已用完、存在冲突、作者已取消或缩小续接再次超时
- **THEN** 不从本路径再次派发；Run 保留可核对成果，失败、取消或受阻原因按实际情况报告，不宣称整书已交付

### Requirement: Proactively reduce settled history in regular whole-book requests

不等待供应商上下文窗口将耗尽，符合整书资格的后续常规主 Agent 请求 SHALL 主动缩减过往已结算的大型或重复往返。已结算的旧目标分页、查询或批量工具往返 SHALL 按完整协议单元处理，使用有界状态和回执替代可移除的详细历史；保留必要原始作者指令、完整目标及其定位、适用指南、当前动作证据、本次待派发工具结果与所需的近期原生配对。压缩 MUST NOT 重写已保存会话或工具回执、新建摘要模型请求、产生不配对的原生调用/结果，或把必要上下文静默截断以通过输入预算。

#### Scenario: Reduce real request input even under a wide context window

- **WHEN** 受支持协议的常规整书请求有多个已结算的旧登记、搜索和批量工具往返，且未瘦身输入也能装入供应商窗口
- **THEN** 实发请求输入估算低于同一历史未瘦身的对照，最新待交接结果及其原生调用仍正确配对，保留原目标和下一步依赖的证据，不额外调用摘要模型

### Requirement: Focus a pre-scope continuation on the pending control action

绑定作品的主 Agent 在 `pre_scope` 进入既有控制续接时，Harness SHALL 为该次派发单独投影登记所需的输入：本轮作者指令、必要作者证据和约束、绑定作品、适用的原目标信息及必要工具交接。与登记无关且已结算的读稿、搜索和工具往返 MUST NOT 随该投影派发。保留的原生调用与结果 SHALL 完整配对；未派发结果不得被记为已经交接。投影 MUST NOT 改写原会话、已读证据或写入状态。适用的工具声明与本步指令 SHALL 一致；按现有恢复次数、额度、阶段时限和取消规则处理，不得执行未声明调用或因此原样重试。

该阶段受阻时 SHALL 呈现实际失败阶段和原因，区分未声明读取动作、真正的范围拒绝、指代不清与供应商触限或本地时限；不得把未执行范围登记报告为已核验，或把尚未满足的写作报告为交付。

#### Scenario: Discard settled reading context before asking for a scope candidate

- **WHEN** 同会话有未完成整书目标，主 Agent 在多轮已交接回读后于登记前触限，进入只声明适用登记动作的控制续接
- **THEN** 实发续接只保留登记所需信息及完整的必要往返，不携带无关回读轨迹，且不新增摘要请求或改变已读事实；合格候选进入既有核验

#### Scenario: Report an off-tool answer before scope verification

- **WHEN** 紧凑的登记续接仍返回一个未声明的 `book_get_context` 调用，或真正的范围候选已执行但核验拒绝
- **THEN** 前者不执行工具、不进入范围核验，并明确说明登记前的续接返回了未声明的读取动作；后者报告实际核验结果。两者都保留进度，不越权写入，不自动重放同一尝试

#### Scenario: Recover a malformed registration candidate for the same saved goal

- **WHEN** 紧凑续接给出一个完整的 `book_task_scope` 调用，其中参数因包装、字段或长度被拒，但能从该单项明确识别出 `novel.resume` 和同一个保存目标，且无其他动作或选项
- **THEN** Harness SHALL 在同轮用宿主保存的候选补齐登记参数，将动作交给现有范围核验。放错层级的可用 `sourceQuote` SHALL 保留并在正确字段交给原核验，空引用按省略处理。修复代码不得猜测无法解析的动作、目标或额外选项。支持选中保存目标的无参数动作，它通过同一个范围核验，并保留原生调用和结果配对
