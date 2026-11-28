## Why

Writer 的模型设置目前只预填 DeepSeek。使用其他供应商时，作者需要在自定义表单里逐项填写地址和协议。编辑页重新挂载时还会丢失 AI 会话的模型选择，回到配置列表第一项。

## What Changes

- 在模型设置中新增 OpenAI API、Claude API、智谱 GLM、Kimi、Qwen、火山引擎（方舟）、Gemini 和 Ollama 预设。新建时预填地址和协议，模型 ID 仍由作者填写。
- 在厂商选择页和已保存配置列表显示本地打包的官方品牌标识。端点和协议参考 cc-switch 的官方 API 预设与供应商文档。
- 使用现有三种协议。Ollama 的本地配置允许留空 API Key，Gemini 的 Chat Completions 路径保留工具续传所需的签名。
- 在本机为每本书的每个 AI 会话记住具体模型配置。切换下拉时立即生效，回书库再进入并打开同一会话时恢复选择。为新会话和缺少有效记录的会话提供当前小说的默认选择。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `background-agent-harness` 增加官方供应商预设、本地 Ollama 的凭据选项和 Gemini 工具续传，规定按小说与会话恢复配置选择的行为。

## Impact

- 涉及模型设置页、品牌图标资源、共享配置类型、配置读写和 Chat Completions 适配器，以及 AI 侧栏的本机偏好。
- 功能验收使用用户提供的本地 GLM 配置，验证从书库重进后的会话选择和请求路由。八个预设的接入依据是源码和协议文档。
