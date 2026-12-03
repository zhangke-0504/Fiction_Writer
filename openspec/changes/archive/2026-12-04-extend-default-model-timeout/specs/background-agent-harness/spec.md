## ADDED Requirements

### Requirement: Use a shared default total timeout for ordinary model requests

未选择其它时限策略的模型请求 SHALL 使用 1,200 秒的单一绝对总时限，适用于所有支持的协议、供应商和工作区。客户端传输自身的默认响应头等待和响应体等待 MUST NOT 提前截断这类请求。收到响应头、SSE 数据或进行连接补发不重置总时限；作者取消仍立即生效。明确配置的调用时限、分阶段截止和任务级边界 SHALL 沿用各自策略。

#### Scenario: A slow ordinary request starts with the extended deadline

- **WHEN** 普通模型请求在 Chat、Responses 或 Messages 上实际派发，且调用方未指定不同策略
- **THEN** 派发诊断记录 `totalTimeoutMs: 1200000`；客户端默认的较短 HTTP 等待不提前终止该请求

#### Scenario: Preserve cancellation, failures and independent deadlines

- **WHEN** 作者在请求尚未结束时停止、请求到达本地总时限、网关提前返回错误，或调用方使用连接探测、行内补全或分阶段流策略
- **THEN** 停止、本地时限及外部错误分别沿用各自分类；独立短时限和恢复规则不因共享默认值改变
