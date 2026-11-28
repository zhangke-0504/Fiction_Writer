## ADDED Requirements

### Requirement: Remember the selected model configuration for each novel session

AI 侧栏 SHALL 在本机按 `bookId` 和 `sessionId` 记住用户选中的具体模型配置 ID。用户切换下拉时 SHALL 立即记录选择，并更新该书最近一次明确选中的配置。选项 SHALL 按已保存的配置 ID 匹配，同厂商的多条配置可分别恢复。重新进入编辑页并打开会话、切换会话或重启应用后，侧栏 SHALL 恢复该会话仍有效的配置。

新会话草稿和没有有效记录的已保存会话 SHALL 优先使用该书最近一次仍可用的明确选择，其次使用列表中首条可用配置。没有已保存配置时 SHALL 提供模型设置入口。配置未加载、重新加载或旧记录失效时，显示用的回退值 MUST NOT 覆盖已记住的选择。

首次发送创建 Session 并取得 ID 时，侧栏 SHALL 把草稿配置关联到新会话，即使该选择来自默认值。创建期间发生的较新改选 SHALL 成为新会话的下拉偏好。本轮运行 SHALL 使用发送瞬间的配置，后续由用户改选的配置只用于下一轮。

#### Scenario: Restore a selection after returning to the library without sending

- **WHEN** 用户打开已有会话并改选一条非首项配置，未发送就回书库，随后重新进入同一本书并从历史打开同一会话
- **THEN** 下拉选中刚才保存的配置，下一次发送采用该配置

#### Scenario: Recover distinct selections in separate sessions and novels

- **WHEN** 用户在同一本小说的两个会话中分别选用同一厂商的两条配置，并在同一本书的会话之间以及同名小说之间切换
- **THEN** 两个会话按各自的配置 ID 恢复，同名小说的偏好也各自独立，重启应用后仍能恢复

#### Scenario: Carry a draft selection to its first persisted session

- **WHEN** 新会话草稿使用该书最近选中的有效配置，首次发送时成功取得会话 ID
- **THEN** 新会话记住草稿配置，之后打开该会话仍选中它；首轮启动被拒绝时，在同一会话重试仍可使用已记录的选择

#### Scenario: Preserve the next selection while creating a new session

- **WHEN** 用户提交新会话的首条消息后，在会话创建返回之前改选另一条配置
- **THEN** 首条消息使用提交时的配置，新会话的下拉和下一次发送使用较新的选择

#### Scenario: Resolve unavailable and missing preferences

- **WHEN** 当前会话的记忆配置未出现在已保存列表中，或当前会话尚无选择记录
- **THEN** 侧栏先尝试该书的有效偏好，再尝试首条可用配置，保留已有记忆记录；配置列表为空时显示模型设置入口并禁止发送

## MODIFIED Requirements

### Requirement: Multiple model profiles and protocol adapters

模型设置 SHALL 支持新增、编辑和保存多条具名配置。每条配置 SHALL 有名称、请求地址和手输的模型 ID，协议置于可展开区。Ollama 配置 SHALL 允许省略 API Key，其他新建配置 SHALL 要求 API Key。新建配置 SHALL 先展示供应商选择页。「模型厂商」 SHALL 提供 DeepSeek、OpenAI API、Claude API、智谱 GLM、Kimi、Qwen、火山引擎（方舟）、Gemini 和 Ollama。所有内置厂商 SHALL 在选择页和已保存配置列表使用随应用打包的官方品牌标识。用户 SHALL 可通过独立的「自定义配置」入口打开同一表单。已保存配置 SHALL 直接打开编辑。

供应商标识与协议 SHALL 分开保存，协议可选择 OpenAI Chat Completions、OpenAI Responses 和 Anthropic Messages。应用 MUST NOT 代理拦截请求或提供账号登录、远程模型选择或用量展示。保存时仅允许已适配的供应商查询选定模型的能力。各协议 SHALL 支持流式文本、完整工具调用和结果回传，并提供不读取作品的连接测试。配置密钥 SHALL 由应用侧单独保护，MUST NOT 出现在配置详情、工具环境、Session 历史、日志或仓库。

#### Scenario: Configure and select distinct profiles

- **WHEN** 用户在设置中保存两条地址和协议不同的配置并重新打开应用
- **THEN** 两者仍可在 Harness 选择，设置展示名称、地址、模型、协议及适用的额度信息，不回传密钥明文

#### Scenario: Complete a tool round-trip per protocol

- **WHEN** 针对每种协议的受控端点分块返回工具调用参数
- **THEN** 适配器使用该配置的端点和鉴权，收齐并校验参数后调用工具，以该协议的调用身份提交结果，并接收后续流式回复

#### Scenario: Preserve requested DeepSeek continuation fields

- **WHEN** DeepSeek Chat Completions 端点在启用思考的工具轮次要求接续所需的推理字段
- **THEN** 同一轮的后续请求包含要求的原生状态，跨协议 Session 历史和应用日志不记录该原生字段

#### Scenario: Report tool incompatibility separately from basic connectivity

- **WHEN** 测试地址能返回普通文本但经工具往返检测不能完成调用
- **THEN** 测试结果分别给出连接成功、工具验证未通过的状态，而不自动改用其他协议或向其他地址发送密钥

#### Scenario: Test the current model configuration before saving

- **WHEN** 用户编辑现有配置或填写新配置，并在保存前点击「测试连接与工具」
- **THEN** 应用测试表单当前的地址、模型、协议和适用密钥，不保存配置。已保存的 Key 只用于同源地址，换源时可使用本次显式录入的 Key。表单后续修改会清除旧结果

#### Scenario: Reuse one saved profile across novels

- **WHEN** 作者保存一次有效配置，在两本新建的小说发起请求，重启应用后再次发送
- **THEN** 所有请求复用该应用级配置及已保存的模型能力，不需按小说重新填写密钥或识别额度；小说目录不写入供应商凭据

#### Scenario: Pick a vendor before setting up a profile

- **WHEN** 用户打开「新建配置」并选择任一厂商，或返回后选择「自定义配置」
- **THEN** 厂商预设与自定义入口使用同一表单，选取厂商时预填对应默认地址和协议，两者均可编辑，模型仍手填；选择与返回不联网，已保存配置直接打开编辑

#### Scenario: Use an official Anthropic base URL from Claude Code

- **WHEN** 配置填写已适配的 Claude、DeepSeek、智谱、Kimi、Qwen 或火山方舟官方 Messages 基础地址
- **THEN** 读取或保存时使用 Anthropic Messages，连接检测和运行都只追加一次 `/v1/messages`。Claude 和 DeepSeek 发送 `x-api-key`，智谱、Kimi、Qwen 和火山方舟的兼容入口使用 Bearer

#### Scenario: Preserve official OpenAI stateless reasoning in Responses

- **WHEN** 使用官方 OpenAI Responses，模型返回工具调用和推理状态
- **THEN** Writer 以无服务端存储模式请求加密推理内容，在同一运行的后续请求中回传相应原生状态

#### Scenario: Use a local Ollama profile without a credential

- **WHEN** 用户用 Ollama 预设填写本机已安装的模型 ID，留空 Key 后保存、重新打开应用并发起请求
- **THEN** 配置可以加载和使用，按 Chat Completions 发送无鉴权请求，并在同一运行中回传收到的 `reasoning` 和工具结果。显式选择 Messages 时，本机入口使用 `/v1/messages`

#### Scenario: Return the Gemini tool call signature

- **WHEN** Gemini 的 OpenAI 兼容接口在流式工具调用中返回接续所需的签名
- **THEN** Writer 在同一轮运行的后续请求中为对应工具调用原样回传签名；签名仅保留在该运行的协议状态中
