## MODIFIED Requirements

### Requirement: Multiple model profiles and protocol adapters

模型设置 SHALL 支持新增、编辑和保存多条具名配置。每条配置 SHALL 有名称、请求地址和手输的模型 ID，协议置于可展开区。Ollama 配置 SHALL 允许省略 API Key，其他新建配置 SHALL 要求 API Key。新建配置 SHALL 先展示供应商选择页。「模型厂商」 SHALL 提供 DeepSeek、OpenAI API、Claude API、智谱 GLM、Kimi、Qwen、火山引擎（方舟）、Gemini 和 Ollama。所有内置厂商 SHALL 在选择页和已保存配置列表使用随应用打包的官方品牌标识。用户 SHALL 可通过独立的「自定义配置」入口打开同一表单。已保存配置 SHALL 直接打开编辑。

供应商标识与协议 SHALL 分开保存，协议可选择 OpenAI Chat Completions、OpenAI Responses 和 Anthropic Messages。应用 MUST NOT 代理拦截请求或提供账号登录、远程模型选择或用量展示。保存时仅允许已适配的供应商查询选定模型的能力。各协议 SHALL 支持流式文本、完整工具调用和结果回传，并提供不读取作品的连接测试。自定义配置的连接测试 MUST NOT 查询、验证或写回供应商额度，也不以手填额度为测试前提；仅用受限的探针请求分别验证普通文本和工具往返。配置密钥 SHALL 由应用侧单独保护，MUST NOT 出现在配置详情、工具环境、Session 历史、日志或仓库。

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

- **WHEN** 用户编辑现有配置或填写新配置，并在保存前点击「测试连接」
- **THEN** 应用测试表单当前的地址、模型、协议和适用密钥，不保存配置。已保存的 Key 只用于同源地址，换源时可使用本次显式录入的 Key。表单后续修改会清除旧结果

#### Scenario: Test a custom profile without resolving provider limits

- **WHEN** 用户测试自定义配置的当前表单，或按已保存的自定义配置发起测试，不论额度留空、已填写或表单中待修改的额度不符合保存规则
- **THEN** Writer 仅按当前配置向对应协议的模型操作发送受限的文本和工具探针，不访问模型列表或额度查询接口，不使用或校验手填额度，不保存或修改配置，也不把连接通过报告为额度有效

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

### Requirement: Persist model limits while saving a global model profile

保存模型配置 SHALL 为本次表单解析生效额度并将配置原子持久化。仅选用 DeepSeek 供应商且官方地址和协议匹配的配置 SHALL 在限定时间内在线查询。智谱供应商 ID 和 Chat 协议匹配且地址与模型构成下列组合时，配置 SHALL 使用官方文档对应的本地兜底，按 `1,000,000` 上下文、`131,072` 最大输出、`provider-fallback` 来源和 `not_supported` 查询状态解析。

- 标准 Chat 地址 `https://open.bigmodel.cn/api/paas/v4` 适用于 `glm-5.2`、`glm-5.3`、`glm-5.3-flash`、`glm-5.3-flashx` 和 `glm-5.3-flashx-legal`。
- Coding Plan Chat 地址 `https://open.bigmodel.cn/api/coding/paas/v4` 适用于 `glm-5.4` 和 `glm-5.3-flash`。

不匹配的智谱地址、协议或模型组合 SHALL 使用通用兜底，包括标准 Chat 地址上的 `glm-5.4`。自定义配置和中转端点 MUST NOT 因同名模型使用这些官方额度。查询不得将凭据转发给不匹配的站点或跨源复用旧 Key，不发送作品、生成请求或原始供应商错误。供应商能力缺失、无效或查询失败 SHALL 保存当前配置适用的兜底并显示来源，不要求另行点击检测。凭据保护或配置写入失败仍不得报告保存成功。

自定义配置的新建和编辑表单 SHALL 在「高级选项」中提供可选的「上下文窗口」与「单次最大输出」字段，单位为 token。保存 MUST NOT 查询供应商能力。每项手填值 SHALL 独立保存与回显；每项留空或清空后保存 SHALL 分别使用通用兜底 `64,000` 与 `8,192`。设置页 SHALL 区分每项生效值来自手填还是默认。手填值须为正安全整数，合并后的最大输出须不超过上下文窗口；无效额度 SHALL 给出可定位的校验反馈且不修改原配置。旧自定义配置没有手填数据时 SHALL 直接使用通用兜底而无需重写。随后启动的 Run SHALL 使用保存后解析的生效额度。

读取既有匹配的智谱配置 SHALL 使用当前本地额度，包括缺少能力字段或保存了旧通用兜底的配置。读取 SHALL 无须重写已保存配置。其他既有无能力字段的配置 SHALL 可用对应本地兜底加载。不在启动、建书或运行时自动查询。活动 Run SHALL 继续用启动时解析的配置。

#### Scenario: Save provider-declared limits without a second action

- **WHEN** 已选 DeepSeek 且地址与协议匹配，用户手填模型 ID 并点「保存」，官方查询返回多条模型中的匹配条目及有效额度
- **THEN** 配置保存该模型的上下文窗口、最大输出及供应商来源并在设置页显示，不使用列表第一项替代、不生成正文、不额外要求测试连接

#### Scenario: Resolve documented limits locally for official Zhipu Chat profiles

- **WHEN** 读取或保存官方智谱 Chat 配置，分别检查标准 Chat 的五个匹配型号与 Coding Plan Chat 的 `glm-5.4`、`glm-5.3-flash`。对照包括标准 Chat 的 `glm-5.4`、Coding Plan Chat 的 `glm-5.3-flashx-legal`、其他地址和协议、自定义配置及中转端点
- **THEN** 匹配配置使用 `1,000,000` 上下文和 `131,072` 最大输出，记录现有 `provider-fallback` 来源和 `not_supported` 查询状态，不发起能力查询。匹配旧配置读取时直接使用当前本地值，原配置文件无需重写。未手填的对照配置使用通用兜底

#### Scenario: Save with the appropriate fallback when capability discovery fails

- **WHEN** 已知官方 DeepSeek 模型查询超时、失败或返回不合法额度，或者配置是未识别的官方模型或未手填额度的自定义配置
- **THEN** 前者按适用的 DeepSeek 兜底 `1,048,576` 上下文和 `393,216` 最大输出保存。后者按通用兜底 `64,000` 和 `8,192` 保存。两者均标明降级，不宣称已测通写作请求

#### Scenario: Do not query official capabilities with a gateway credential

- **WHEN** 地址是中转网关、伪似官方域名，或其他与所选协议不匹配的路径，即使模型 ID 与已适配的官方模型相同
- **THEN** Writer 不向官方查询端点发送该凭据，不因模型同名套用官方额度，也不阻止有效配置按适用的本地兜底或自定义手填值保存。若合规的官方查询返回重定向，Writer 不跟随也不转发凭据，视为查询失败并使用相应兜底

#### Scenario: Replace capability data when changing a profile

- **WHEN** 用户编辑配置并保存不同模型或端点，或在旧版留下的配置上首次保存
- **THEN** 新额度按更新后的配置身份解析，不能沿用不同身份的已解析供应商额度；自定义配置以本次表单提交的额度为准。保持配置 ID 与已有会话引用。同源留空 Key 使用已安全保存的 Key，切到不同来源时不得自动把旧 Key 用于新查询

#### Scenario: Save independent custom limits and restore defaults

- **WHEN** 用户在自定义配置中只填写上下文窗口并保存，重启后重新编辑，再填写输出上限，之后清空其中一项并保存
- **THEN** 每次保存和读取都不查询供应商；每项只在手填时使用其值，否则独立使用其通用默认值。编辑表单回显手填值而不把默认值填入空字段，设置页显示每项生效值和来源。随后启动的 Run 使用对应生效值，活动 Run 的额度不变

#### Scenario: Reject invalid custom limits without replacing the saved profile

- **WHEN** 自定义配置保存时包含非正安全整数，或合并默认值后单次最大输出大于上下文窗口
- **THEN** Writer 指出额度问题，不保存无效配置，也不自动截断数值或替换为默认值
