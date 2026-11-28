## Context

`src/Settings.tsx` 负责预设选择和共用表单。`electron/agent/profiles.ts` 在保存和启动加载时校验供应商，并从应用存储中解析凭据。现有适配器根据协议拼接请求路径，发送 SSE 请求并完成工具往返。DeepSeek 有独立的额度查询，其他供应商可使用已有通用额度兜底。

`src/main.tsx` 在离开编辑页时卸载 `Harness`。目前选择存在组件内，重进时回退到列表第一项。书库和会话已经有稳定的 `bookId` 与 `sessionId`，编辑保存过的模型配置也会保留 `ModelProfile.id`。

## Goals / Non-Goals

本次范围是新增八家供应商预设、为所有内置厂商提供官方品牌标识、处理两处协议兼容细节，以及 AI 侧栏的本机配置记忆。沿用直连 API、手填模型 ID、应用级加密凭据、现有连接检测和当前的会话历史入口。

## Decisions

### 共用供应商定义和现有协议适配

共享供应商定义供设置页、`ProviderId` 以及配置加载和保存校验使用。预设使用下表的基础地址，具体操作路径由现有适配器拼接。智谱用标准国内 API，Kimi 用国内 API，Qwen 和火山方舟用国内按量 API。不同地区、套餐和现有 DashScope Key 可在表单中填写对应地址。新增预设沿用通用额度兜底。

| 供应商           | 基础地址                                                  | 默认协议                |
| ---------------- | --------------------------------------------------------- | ----------------------- |
| OpenAI API       | `https://api.openai.com/v1`                               | OpenAI Responses        |
| Claude API       | `https://api.anthropic.com/v1`                            | Anthropic Messages      |
| 智谱 GLM         | `https://open.bigmodel.cn/api/paas/v4`                    | OpenAI Chat Completions |
| Kimi             | `https://api.moonshot.cn/v1`                              | OpenAI Chat Completions |
| Qwen             | `https://maas.qianwenaiapi.com/compatible-mode/v1`        | OpenAI Chat Completions |
| 火山引擎（方舟） | `https://ark.cn-beijing.volces.com/api/v3`                | OpenAI Chat Completions |
| Gemini           | `https://generativelanguage.googleapis.com/v1beta/openai` | OpenAI Chat Completions |
| Ollama           | `http://localhost:11434/v1`                               | OpenAI Chat Completions |

这组地址使用 cc-switch 固定提交中的直连模板和预设，以及 Google 的官方兼容接口。[cc-switch API 模板](https://github.com/farion1231/cc-switch/blob/9964217e6a22bc7ef954d2c8e43a6e591d5dbfeb/src-tauri/src/zcode_config.rs#L485) · [cc-switch Pi 预设](https://github.com/farion1231/cc-switch/blob/9964217e6a22bc7ef954d2c8e43a6e591d5dbfeb/src/config/piProviderPresets.ts) · [Google OpenAI 兼容 API](https://ai.google.dev/gemini-api/docs/openai)

保存和加载配置时，`shared/model-providers.ts` 中从 cc-switch 核对过的官方 Claude Code 基础地址使用 Anthropic Messages。基础地址可带 `/v1`，实际请求总是拼接一次 `/v1/messages`。智谱、Kimi、Qwen 和火山方舟的兼容或订阅地址用 `Authorization: Bearer` 对应 `ANTHROPIC_AUTH_TOKEN`。Claude 和 DeepSeek 的官方 Messages 使用 `x-api-key`。对于本机 Ollama，显式选择 Messages 时同样使用版本化路径，可省略鉴权。 [cc-switch Claude Code 预设](https://github.com/farion1231/cc-switch/blob/9964217e6a22bc7ef954d2c8e43a6e591d5dbfeb/src/config/claudeProviderPresets.ts) · [智谱 Claude Code 配置](https://docs.bigmodel.cn/cn/coding-plan/tool/claude) · [DeepSeek Anthropic 兼容 API](https://api-docs.deepseek.com/guides/anthropic_api)

官方 OpenAI Responses 使用无服务端存储的请求，始终请求加密推理内容，以便在同一运行的工具往返中回传状态。Ollama 的 Chat Completions 按其 `reasoning` 字段读取和回传推理状态。 [OpenAI Responses API](https://platform.openai.com/docs/api-reference/responses/create) · [Ollama 兼容接口源码](https://github.com/ollama/ollama/blob/main/openai/openai.go)

「测试连接与工具」捕获点击时的表单值，复用保存时的字段校验和地址归一化，通过同一个连接检测适配器发送合成请求。新输入的 Key 通过现有 Electron 凭据保护传给后台，留空时可复用同源的已保存 Key。测试无需保存，也无需执行额度发现。表单内容再变更时清除旧测试结果。

### 打包官方品牌标识

设置页根据供应商 ID 选用本地打包的图标。厂商选择页和已保存配置列表使用同一套图标，厂商名或配置名继续可见。火山引擎条目使用火山引擎或火山方舟的官方标识。素材以厂商品牌页、官网资产或官方项目仓库为准，保留出处。 [DeepSeek](https://api-docs.deepseek.com/img/favicon.svg) · [OpenAI](https://openai.com/brand/) · [Claude](https://claude.com/icon.svg) · [智谱](https://www.bigmodel.cn/static/images/favicon.png) · [Kimi](https://www.kimi.com/favicon-light.ico) · [Qwen](https://qwenlm.github.io/img/logo.png) · [火山引擎](https://portal.volccdn.com/obj/volcfe/misc/favicon.png) · [Gemini](https://www.gstatic.com/lamda/images/gemini_sparkle_4g_512_lt_f94943af3be039176192d.png) · [Ollama](https://ollama.com/public/icon-64x64.png)

### 处理无密钥 Ollama 和 Gemini 工具续传

Ollama 预设允许空 Key，存储和解析阶段接受无密文的 Ollama 记录，传输阶段只在有 Key 时发送鉴权头并执行凭据脱敏和泄露检查。Ollama 若填了 Key，继续走现有安全存储。其他厂商和自定义配置沿用当前凭据规则。

Gemini 的流式 Chat 工具调用可能携带 `extra_content.google.thought_signature`。随分块组装保存与该工具调用对应的签名，构造同一 Run 的后续请求时把签名原样发回对应调用。签名属于协议私有的内存状态。现有历史、工具入参和日志只消费它们各自需要的字段。 [Google 签名文档](https://ai.google.dev/gemini-api/docs/thought-signatures?generate-content=true#openai) · [cc-switch Chat 透传](https://github.com/farion1231/cc-switch/blob/9964217e6a22bc7ef954d2c8e43a6e591d5dbfeb/src-tauri/src/proxy/providers/codex_chat_common.rs#L196)

### 按小说和会话保存选择

复用渲染层本机偏好的存储方式。显式下拉改动立即保存具体配置 ID。已保存会话写入 `bookId + sessionId` 对应的偏好，草稿和已保存会话的显式改动都更新该书最近选过的配置。直接打开或切换会话只读取偏好，避免把浏览历史变成默认值更新。

显示时依次查找当前会话的有效配置、当前书最近选择的有效配置、列表首条配置。存在配置但历史偏好缺失或失效时，回退值只用于当前显示和发送。配置列表为空时提示前往设置。异步加载和刷新配置列表时保留原偏好，以便有效 ID 再次可用时恢复。

新会话仍在首次发送时取得 ID。创建成功后把草稿的配置选择关联到该 ID，涵盖直接采用默认配置的情况。若在创建请求返回前又改选，下拉偏好跟随最新选择，已提交的 Run 使用发送时捕获的配置。会话删除成功后可按对应 ID 清理偏好。

把选择放入本机界面偏好，可在切换页面和重启后恢复，也可在还没发送时记录。历史页继续按当前小说的会话快照决定初始视图。旧会话无选择记录时自然走当前书的默认配置。

## Risks / Trade-offs

- 供应商的 API 套餐、地区和模型能力不同。基础地址与协议可编辑，额度沿用通用兜底，本机 Ollama 由作者填写已安装且支持所需工具能力的模型 ID。
- 会话偏好保存在当前应用的本机数据里。转移书库或使用另一套应用数据目录时按那套环境的配置解析默认值。
- 旧版配置读取器仅接受 DeepSeek 和自定义 ID，并要求有密文。升级后保存了新厂商记录或无密钥 Ollama 记录时，降级到该读取器会遇到格式不兼容。

## Migration Plan

升级后按现有规则读取旧配置并保留配置 ID。会话偏好从空记录开始，作者首次明确改选或新会话取得 ID 后逐步建立。
