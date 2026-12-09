## ADDED Requirements

### Requirement: Trace the resolved thinking option at model dispatch

内置配置的每次 Harness Run 实际请求 SHALL 通过派发事件记录作者选择、最终序列化的思考选项和映射状态，并可按 `runId`、`spanId` 及用途关联。记录 SHALL 区分省略可选字段的模型默认、显式档位和显式关闭。记录只使用已注册的有限选项 ID、分类与安全关联字段。供应商传回的任意值、端点、凭据、请求响应内容、提示、附件、原生思考和稿件 MUST NOT 进入日志。派发事件反映本地传输交接，响应和业务结果由各自事件核对。

#### Scenario: Correlate the selected and dispatched option

- **WHEN** 一个 Run 用同一支持档位派发普通请求、读回和恢复，另一个 Run 的作者选择模型默认值或显式关闭思考
- **THEN** 每次派发都可通过请求标识核对用途、作者选择及实际派发选项。模型默认、显式档位和显式关闭可区分

#### Scenario: Keep dispatch evidence separate from results

- **WHEN** 一个请求已派发后服务端拒绝或连接中断，另一个请求在派发前被拒绝
- **THEN** 前者各自保留实际派发和终态，后者只记录拒绝。日志不含请求、响应或其它内容
