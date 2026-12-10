## Context

供应商标识与协议已分开保存。Gemini 内置预设走 OpenAI Chat Completions；`gemini_for_test` 是使用 Responses 的已有自定义配置。作者确认同一地址、模型和 Key 已在 Antigravity 通过 GenAI 验证；这不代替 Writer 的原生流式及工具往返验收。

设置页的测试可解析未保存表单，并在同源时复用已有 Key。Harness 的 HTTP/SSE 传输负责请求预算、超时、取消、重试、拒绝重定向和结构化诊断；目前三种协议各自映射请求、解析流和处理接续。新增协议应复用这些边界，避免连接探针与正式调用存在不同线路。

## Goals / Non-Goals

**Goals:**

- 在自定义及内置厂商表单增加显式的 `genai` 协议；保存、重新加载、连接测试和 Harness 使用同一协议。
- 支持 Gemini Developer API 风格的流式文本和 Writer 工具往返，保留同一 Run 内的原生接续状态。
- 使用 `gemini_for_test` 验收，仅改协议，无须重新填写地址、模型、Key 或额度。

**Non-Goals:**

- 不修改任何内置厂商的预设默认值，不迁移已保存配置，不新增 SDK、Vertex AI、Interactions API 或多媒体能力。
- 不查询模型列表或额度，不新增思考档位；GenAI 使用服务端的默认思考设置，不发送兼容接口的 `reasoning_effort`。

## Decisions

### 1. 把 `genai` 作为显式协议，不按模型名或域名推断协议

统一更新共享类型、设置表单、配置保存和反序列化，以及诊断允许值。保持供应商身份、模型 ID、凭据和手填额度规则不变。内置厂商的 GenAI 选择仅决定传输，不继承其他协议的能力发现、思考映射或自动接口归一。内置预设的默认地址不变，选用 GenAI 时由用户填写支持原生接口的地址。新增协议使用共享传输中的独立请求转换和解析分支，不借用其他协议的请求体或回退分支。相比 SDK，直接使用 REST 能沿用现有传输策略，并让自定义服务地址的派发可验证。

### 2. 以配置地址为前缀组装原生操作

连接测试和 Harness 都向 `<配置地址>/models/<模型 ID>:streamGenerateContent?alt=sse` 发送 POST。沿用配置中的源和路径前缀（例如 `/v1`），不会补写或替换成 `/v1beta`。模型 ID 作为单个安全编码的路径段；若支持 `models/` 资源名形式，只归一出站路径，不修改保存值。官方 API 请求格式见 [Google 流式内容参考](https://aistudio.google.com/api-reference/generate-content/stream-generate-content)。

默认用 `x-goog-api-key` 请求头，Key 不进 URL。按同源规则复用保存的凭据，不跟随重定向，不自动切换协议、地址或鉴权方式。目标网关的实际鉴权头在实现时核对；若有证据表明它只接受 Bearer，在不改变表单字段的前提下设计明确且可测试的网关兼容规则，不双发 Key，不做运行时试探回退。

### 3. 分开显示文本与原生接续状态

- 将系统指令、用户与模型文本、输出上限和工具定义映射到 `systemInstruction`、`contents`、`generationConfig.maxOutputTokens` 和 `tools[].functionDeclarations`；按官方 JSON Schema 字段映射工具入参，覆盖真实 Writer 工具而非只覆盖探针的空对象。
- 流式解析逐块输出非思考文本，汇总完整的函数调用并复用现有协议级参数检查与 Harness 工具执行路径。解析结束状态时区分正常结束、输出上限、服务端拒绝和截断；仅有元数据的帧不能算文本连通。
- 同一 Run 的接续使用 Gemini 返回的原始 `Content.parts` 顺序；不移动、合并、合成或丢弃带 `thoughtSignature` 的片段，即使签名在文本或空文本片段上。对并行调用，工具结果按原调用顺序成组回传；服务端给出调用 ID 时原样配对，没有 ID 时使用仅供 Harness 使用的本地 ID，不伪造远端 ID。原生状态只在 Run 内消费，不写入 Session 或日志。参见 [Google 工具调用指南](https://aistudio.google.com/docs/function-calling?generate-content=true)和[签名规范](https://aistudio.google.com/docs/thought-signatures?generate-content=true)。

### 4. 本地回归与真实验收分开

本地 SSE 夹具断言路径前缀、请求头、文本分块、工具声明和结果接续；测试覆盖签名晚于正文到达、并行同名调用和只有文本成功的情况。设置回归验证协议可重新加载、尚未保存的表单使用原有 Key 且不落盘、额度查询没有发生。

真实验收从 Writer 设置打开 `gemini_for_test`，只切换协议，先运行现有的合成文本和工具探针。只有 Writer 两项都通过才保存；若失败，保持原配置，按诊断 ID 排查实际请求路径、鉴权类型或工具接续，不更换地址、模型或 Key。Antigravity 的成功和本地夹具的成功均不能标记为 Writer 的真实验收通过。真实探针观测到第三请求在收到响应头前耗尽 18 秒，因此仅 GenAI 的工具结果回传探针获得最多 36 秒，整个探针仍受原有 58 秒总时限约束，不自动重试。

## Risks / Trade-offs

- 网关可能与官方接口在鉴权头或细节上有差异 → 先用官方原生语义实现，再用目标网关的证据定位差异；不依据模型名改协议或重写地址。
- 透传原始片段可能扩大同一 Run 的上下文 → 纳入现有上下文预算；不通过破坏签名边界来单独裁剪原生片段。
- 文本成功可能掩盖工具接续失败 → 界面和诊断都分别记录两步结果，验收要求两项都过。

## Migration Plan

不做数据迁移。仅在成功验收后通过设置显式保存 `gemini_for_test` 的协议变更；其他配置不动。如需恢复，可在支持两种协议的版本里把该配置切回原协议后保存。

## Open Questions

已验证目标网关接受默认的 `x-goog-api-key`，Writer 的流式文本和工具往返均通过；不需要网关专用鉴权规则，也不需要调整地址、模型、Key 或额度。
