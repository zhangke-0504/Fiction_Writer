## ADDED Requirements

### Requirement: Trace web lookup outcomes separately from model transport and source dispatch

对于每次实际发起传输且在工具内观察到终态的 `web_search` 或 `web_fetch`，worker SHALL 在执行处尝试记录一次 `web.lookup_finished`，关联 Run、调用、发起模型请求和适用的子任务。事件 SHALL 只携带既有安全关联字段、限定工具名、有限结果类别、实际可见的网页状态码及可观察的响应字节截断标志。类别 SHALL 区分候选、无匹配、验证页、未知结果页、HTTP 状态错误、类型不支持、无正文、可读正文、超时、I/O 失败和取消。网页状态 MUST NOT 借用模型 HTTP 状态或由异常文本猜测。

执行终态、工具结果派发和网页正文派发 SHALL 可分别核对。该事件 MUST NOT 包含搜索词、URL、域名、头、原始参数、摘要、网页或书稿内容、凭据、异常消息及其任意自由文本副本。诊断失败 MUST NOT 改变工具结果、重试或取消行为。

#### Scenario: Join a failed search and a later successful fetch by call rather than model status

- **WHEN** 主 Agent 的模型请求返回 200，搜索实际收到 429，子任务随后成功抓页并在后续模型请求中收到正文
- **THEN** 维护者可按 Run 和各自 `callId` 分别查到搜索状态、抓页状态与子任务归属，并通过 `tool.result_sent` 和 `web.source_dispatched` 核对接收请求的 `spanId`；模型的 200 不能覆盖网页的 429

#### Scenario: Preserve the boundary of the observed response

- **WHEN** 一次请求在收到响应之前失败，另一次收到 200 后读流失败，还有一次只因字节上限而停止读取
- **THEN** 首次没有网页状态，第二次可同时保留 200 和失败类别，第三次能识别响应截断；均不能据此推断跳转链、模型预算裁剪或正文已经交付

#### Scenario: Count executions even when a result is not dispatched

- **WHEN** 一个调用在执行前被拒，一个启动后未进入传输，另一个完成网页请求但结果未派发，最后一个成功结果在历史中重复投影
- **THEN** 前两者无网页执行事件，后两者按各自实际请求各记一次；未派发不记为实读，重复投影不增加网络尝试数

#### Scenario: Accept only bounded web diagnostics

- **WHEN** 查询、响应、异常和引用带唯一敏感标记，或事件使用未知类别、非法状态码、额外字段或非 worker 来源
- **THEN** 合法事件只保留白名单值，非法事件不能写入；敏感标记不进入两路日志，停用或写入诊断失败时调用行为不变
