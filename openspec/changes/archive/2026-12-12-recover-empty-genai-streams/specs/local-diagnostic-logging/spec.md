## ADDED Requirements

### Requirement: Trace the GenAI stream end and bounded empty-stream replay

GenAI 请求诊断 SHALL 在可观察时区分 EOF、`[DONE]` 和读取异常，并独立记录适配器识别到的终态类别与模型输出进度。缺少有效终态、明确触限、其他供应商拒绝或未完成、格式错误、取消和本地超时 SHALL 保留各自分类。HTTP 成功、首事件或零增量计数 MUST NOT 代替协议终态或模型输出判定。

小说主 Agent 的无输出断流恢复 SHALL 关联同一 Run、逻辑轮、触发恢复的失败 span 和实际派发的新 span。诊断 SHALL 区分恢复决定、实际出站、因取消、到期或额度而未出站，以及最终归类。未出站的恢复 MUST NOT 产生新派发预算记录。每次实际派发使用独立 span，可在该 span 下核对随请求交给传输层的前序工具结果。日志只使用固定枚举、有界计数、耗时与安全关联标识。请求和响应内容、正文、原生签名、思考、工具参数与结果、附件、端点和凭据 MUST NOT 写入诊断。

#### Scenario: Correlate the actual failure and replacement attempts

- **WHEN** GenAI 响应以 EOF 或 `[DONE]` 无输出结束并补发成功，且另一个场景在断流前已进行响应头前连接补发
- **THEN** 可分别核对流结束方式、无终态、输出进度、实际断流的原 span、补发的新 span、各次派发预算及最终结果。前序工具交接随实际出站记录，且没有重复的实际工具执行或提交

#### Scenario: Distinguish a blocked replay from an actual dispatch

- **WHEN** 评估恢复后在出站前取消、到期或已无派发额度，或者对照流报告读取异常、已有输出或明确触限
- **THEN** 可定位原请求和真实分类，未出站的恢复没有新派发预算记录，原始流及敏感字段均未留存
