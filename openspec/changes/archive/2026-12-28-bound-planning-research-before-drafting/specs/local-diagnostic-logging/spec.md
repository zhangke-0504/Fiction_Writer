## ADDED Requirements

### Requirement: Preserve and correlate planning investigation budgets and terminal handoffs

诊断 SHALL 能按同一 `runId`、`taskId` 区分规划取材和普通任务，记录本次规划委派的逻辑轮次额度、已用逻辑轮数、终态和真实终止原因。按 `turn` 区分任务内的逻辑决策，按实际 `spanId` 统计模型派发；不得用工具数、`attemptedRequests`、计时或输入估算代替逻辑轮数或供应商用量。等待范围、等待到时、子任务到限、主动部分交付、请求失败和用户停止 SHALL 分别可辨。既有诊断缺失时保持未知。

诊断 SHALL 能串联子终态、实际交给主请求的终态状态或摘要、必要条目、写入结果交接、生成决定所对应的主请求及首次正文请求。无报告的终止应能确认只送达了状态和原因，不能虚报摘要或完整报告。需要定位的主请求与工具调用沿用 `spanId`、`callId`，正式写入另按 `workspace.document.committed` 与修订核实。日志 MUST NOT 记录调查问题、必查点名称、搜索词、网址、原文、提示、原始工具参数、结果、配置或凭据；不将交接等同于模型实际采纳。

#### Scenario: Count a recovered turn and a new assignment separately

- **WHEN** 一项第 N 轮经历合法的同轮补发后仍因额度结束，主 Agent 随后显式补派另一项
- **THEN** 第一项只计 N 轮，派发按各自 `spanId` 可查；终态带 `task_budget` 和实际任务状态，新 ID 的首轮与旧任务分开。单次等待到时不能成为任一任务的终止原因

#### Scenario: Distinguish terminal delivery from the start of writing

- **WHEN** 旧进展已送、终报迟到，另一任务无报告失败，随后主 Agent 修订规划并发起首章
- **THEN** 可区分真正携带各项终态和相关结果的主请求、提交及回执交接、选择写章的请求和 `lane=draft` 的实际派发。仅交状态、索引、同批较早调用、投影省略或未发请求不算已取得相应内容
- **AND** 必要时只在合成夹具内核对实际载荷。缺字段、旧日志或缺事件不能推断已完成、无调查或提前进入正文

### Requirement: Retain valid GenAI child completions with the full worker envelope

在正常的诊断通道中，合法的绑定小说 GenAI 子请求 `model.finished` SHALL 能在包含 `taskId`、`workerId`、请求身份、逻辑轮、连接与流指标的实际字段组合下通过既有白名单并关联原派发。缺失的可选指标不占用无意义的键，实际为零的合法计数仍保留。MUST NOT 放宽字段白名单、32 键上限或内容保护；诊断失败不得改变任务行为。

#### Scenario: Successful child request with no chapter text counter

- **WHEN** 用本地 GenAI 服务返回正常完整工具回复，worker 产生的可选 `textChars` 无值，主进程追加 `workerId`
- **THEN** 同一子请求派发有且只有一条可核对的成功结束记录，保留 `taskId`、`spanId`、协议终态与已有的流进度，主请求记录仍可用。不用 HTTP 200 或后续工具执行推导成功

#### Scenario: Preserve meaningful zeroes and rejection boundaries

- **WHEN** 分别观察确有零字符的指标、取消、超时与不完整流，并在负例提交未知字段或超过 32 个实有键的记录
- **THEN** 合法零值不丢失，异常不变为成功，未知字段和超限事件仍被拒绝，不保存原始负载，不因诊断引入重试
