## Why

Writer 的自定义模型配置目前只能选择 OpenAI 或 Anthropic 兼容协议，不能直接调用提供 Gemini 原生接口的服务。作者已经在 Antigravity 用 `gemini_for_test` 的现有地址、模型和 Key 验证 GenAI 可用，希望在 Writer 里只切换协议即可使用同一配置。

## What Changes

- 为自定义和内置厂商配置增加可选择、保存并重新加载的「Gemini 原生（GenAI）」协议，模型 ID 仍手填，地址仍由作者指定。
- 设置页连接测试和 Harness 共用原生流式适配，支持流式文本、工具调用和结果回传；文本连通和工具往返分别报告。
- 真实验收使用已有的 `gemini_for_test`：只在表单切换协议，复用原地址、模型、已保存的 Key 和手填额度；先测试，文本与工具均通过后再保存。
- 不改变内置厂商的默认地址和协议，不自动迁移现有配置，不增加模型列表或额度查询。Vertex AI 与新的思考档位不在本次范围内。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `background-agent-harness`：扩展自定义和内置厂商配置可选协议，明确原生路由、工具接续和只改协议的连接测试行为。

## Impact

涉及设置表单、共享协议类型、配置读取与保存、Harness 传输适配、诊断事件的协议字段和回归测试。复用现有 HTTP/SSE 传输，不引入 Google SDK，不改变凭据存储机制或既有协议的行为。
