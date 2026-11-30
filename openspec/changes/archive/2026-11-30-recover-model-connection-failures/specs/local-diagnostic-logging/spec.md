## ADDED Requirements

### Requirement: Trace model connection retry attempts and their terminal boundary

诊断 SHALL 区分应用回调错误、响应头前的连接故障、获知重定向或其他 HTTP 状态后的拒绝，以及已有的响应头后流终态。每次实际派发 SHALL 有唯一 `spanId` 和对应的预算记录。连接补发 SHALL 关联该出站请求的首发 span、同一 Run、逻辑轮或写章调用，并记录有界的尝试序号、失败阶段、固定原因、耗时及可取得的 HTTP 状态。现有坏参数、触限和流恢复的因果关联仍用于各自的请求。

诊断 SHALL 区分重试决策、实际派发、退避中取消或到期、核对阻塞与次数耗尽。只有实际交给传输的请求有派发预算记录。正式稿件仍由匹配的工具回执与已提交修订证明。可接受字段为有限枚举、数值和安全关联标识；URL、跳转地址、原始异常、请求或响应内容、凭据及稿件 MUST NOT 进入日志。会话和错误反馈 SHALL 使用固定的安全描述。

#### Scenario: Trace every actual transport attempt on the same request

- **WHEN** 同一主 Agent 逻辑轮或写章调用先遇到五次响应头前暂态失败，第六次合法完成，另一例第六次仍失败
- **THEN** 六次实际派发均有独立 span 并关联首发，可以按实际预算、失败阶段和终态重建顺序。失败尝试的提交数为零，成功提交归属于完整结果，耗尽场景可以核对终止原因

#### Scenario: A considered retry never acquired a dispatch record

- **WHEN** 系统决定退避，但在补发前遇到取消、绝对时限或写章版本冲突；对照例在收到重定向状态后拒绝继续
- **THEN** 终止原因和已实际派发的尝试仍可定位，未派发的尝试没有预算派发记录。重定向只保留安全状态，原始异常、URL、跳转地址和合成内容标记未留存
