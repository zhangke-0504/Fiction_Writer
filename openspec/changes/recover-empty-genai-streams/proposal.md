## Why

2026 年 12 月 11 日，小说主 Agent 的两个只读工具成功返回后，第 2 轮 GenAI 请求收到 HTTP 200 和 SSE 首帧，随后在缺少协议终态、未识别到模型输出的情况下结束。Harness 直接结束了 Run，作者没有收到分析结果。

## What Changes

- 绑定小说的 GenAI 主 Agent 在有效 SSE 以 EOF 或 `[DONE]` 结束、且适配器确认没有模型输出和协议终态时，在同一 Run、同一逻辑轮原样补发一次。首轮和工具结果交接后的请求均适用。
- 补发沿用首次实际派发的请求及绝对截止时间，共用现有一次应用层恢复机会和同轮六次实际派发上限。保留已执行工具的结果，只采用完整的新回复。
- 按协议区分流的结束方式、模型输出进度和已识别终态。记录恢复决定和实际派发的关联，最终错误继续通过当前 Run 的反馈和诊断编号呈现。
- 用本地协议夹具验收恢复行为，并以已配置的 `gemini_for_test` 接入、`gemini-4-neon` 模型执行真实 GenAI 工具往返验收。

## Capabilities

### New Capabilities

### Modified Capabilities

- `background-agent-harness` 增加小说主 Agent 的 GenAI 无输出断流恢复，并将其纳入既有派发和恢复边界。
- `local-diagnostic-logging` 增加流终止分类、恢复决定与实际派发的白名单诊断。

## Impact

- Electron Harness 的 SSE 读取、GenAI 适配器、请求派发、恢复预算和诊断事件合同。
- 本地协议与 Harness 回归测试，以及单独运行的真实 GenAI 验收。Composer、MCP 工具及 Session 存储继续使用现有接口。
