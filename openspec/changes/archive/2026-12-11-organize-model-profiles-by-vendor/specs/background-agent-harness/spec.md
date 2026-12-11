## ADDED Requirements

### Requirement: Test the first model of a saved connection

模型设置 SHALL 在每条已保存接入的列表行上提供「检测连接」。检测以该配置保存顺序的第一条模型和已保存的实际路由、协议、适用凭据为准，不要求配置已启用，也不要求打开编辑页。探针在本次检测中 SHALL 只针对该模型；首模型失败不回退到其他模型，不因检测触发目录、额度查询、稿件读取、启用、配置写入或实际小说 Session。文本和合成工具往返 SHALL 分开报告，两项均通过才显示本次首模型检测通过；结果 MUST NOT 声称其他模型可用。空模型列表 SHALL 提示先添加模型，且不得发送请求。

#### Scenario: Test only the first saved model on an inactive profile

- **WHEN** 作者在列表对一个未启用的多模型配置点击「检测连接」，首模型返回文本并完成合成工具往返
- **THEN** 显示被测模型和检测通过，只向该配置的首模型派发探针；启用项、配置文件、稿件和 Session 不变

#### Scenario: Do not substitute another model when the first check fails

- **WHEN** 首模型的文本失败，或文本成功但工具往返失败，且列表中还有可用的其他模型
- **THEN** 界面展示这次首模型的实际各项结果，不标为整体通过，不请求其余模型

#### Scenario: Do not make a request for a saved profile with no models

- **WHEN** 作者查看已保存但模型列表为空的接入
- **THEN** 检测不可用且给出添加模型的提示；即使旧界面操作抵达后端，实际无模型可检测时也不发探针

## MODIFIED Requirements

### Requirement: Multiple model profiles and protocol adapters

模型设置 SHALL 支持新增、编辑和保存多条具名配置。每个厂商 SHALL 提供「新建」，共用名称、API Key、API 请求地址、高级区协议及有序的模型列表；不设配置级模型 ID。新建 SHALL 归入打开表单的厂商，已有配置以保存的值编辑，不重新应用模板。已适配的 Ollama 本机接入 SHALL 允许省略 API Key；其他新建配置 SHALL 要求 Key。

左栏 SHALL 提供下表的厂商与「自定义厂商」，不再列出外部客户端或无地址预设的其他候选厂商。每个厂商只有一个入口；表中的来源版本不拆成独立厂商或引入地区/套餐选择器，Gemini 和「自定义厂商」是明确保留的空地址模板。品牌图标 SHALL 复用 CC Switch 对应的厂商图标并随 Writer 本地打包，「自定义厂商」使用通用标记。图标 SHALL 在两种主题下可辨识，不依赖网络或参考检出目录，厂商名称 SHALL 对辅助技术可用。

| 厂商           | 参考版本            | 新建 API 请求地址                                                                                 | 默认协议    |
| -------------- | ------------------- | ------------------------------------------------------------------------------------------------- | ----------- |
| DeepSeek       | Claude Code         | `https://api.deepseek.com/anthropic`                                                              | `messages`  |
| Zhipu GLM      | 国内                | `https://open.bigmodel.cn/api/anthropic`                                                          | `messages`  |
| Kimi           | 国内按量            | `https://api.moonshot.cn/anthropic`                                                               | `messages`  |
| 千问 AI 平台   | 按量                | `https://maas.qianwenaiapi.com/apps/anthropic`                                                    | `messages`  |
| 火山引擎       | Agent Plan          | `https://ark.cn-beijing.volces.com/api/plan`                                                      | `messages`  |
| OpenAI API     | Codex API Key 预设  | `https://api.openai.com/v1`                                                                       | `responses` |
| ClaudeAPI      | Claude Code         | `https://gw.apito.ai`                                                                             | `messages`  |
| Gemini         | Writer 通用模板     | 留空                                                                                              | `chat`      |
| Astron         | MaaS 按量           | `https://maas-api.cn-huabei-1.xf-yun.com/anthropic`                                               | `messages`  |
| Baidu Qianfan  | Coding Plan         | `https://qianfan.baidubce.com/anthropic/coding`                                                   | `messages`  |
| BaiLing        | Claude Code         | `https://api.ant-ling.com/anthropic`                                                              | `messages`  |
| BytePlus       | Claude Code         | `https://ark.ap-southeast.bytepluses.com/api/coding`                                              | `messages`  |
| Longcat        | Claude Code         | `https://api.longcat.chat/anthropic`                                                              | `messages`  |
| Meta Model API | Claude Code         | `https://api.meta.ai`                                                                             | `messages`  |
| MiniMax        | 国内                | `https://api.minimax.cn/anthropic`                                                                | `messages`  |
| Mistral AI     | Claude Code         | `https://api.mistral.ai`                                                                          | `chat`      |
| QwenCloud      | 按量                | `https://ap-southeast-1.maas.qwencloudapi.com/apps/anthropic`                                     | `messages`  |
| StepFun        | 国内                | `https://api.stepfun.com/step_plan`                                                               | `messages`  |
| StreamLake     | 国内                | `https://wanqing.streamlakeapi.com/api/gateway/v1/endpoints/kat-coder-pro-v2.5/claude-code-proxy` | `messages`  |
| 腾讯云         | 国内个人 Token Plan | `https://api.lkeap.cloud.tencent.com/plan/anthropic`                                              | `messages`  |
| Xiaomi MiMo    | 按量                | `https://api.xiaomimimo.com/anthropic`                                                            | `messages`  |
| XingChenAGI    | Claude Code         | `https://api-maas.teleai.com.cn`                                                                  | `messages`  |
| 自定义厂商     | Writer 通用模板     | 留空                                                                                              | `chat`      |

作者始终可编辑地址并选择 OpenAI Chat Completions、OpenAI Responses、Anthropic Messages 或 Gemini 原生（GenAI）。厂商归属 SHALL 独立于接入标识、请求地址和协议保存。新建 SHALL 按规范化地址和生效协议选择实际适配器及适用的本机／官方特殊规则。若预设需要额外的路径或鉴权映射，映射 MUST 绑定具体基地址、协议及已确认的接入方式；发现、探针与运行 SHALL 使用各自适用的操作路径和鉴权，不漏加或重复追加版本路径。仅改变导航归属 MUST NOT 改变已有接入的请求地址、鉴权、协议、能力或接入身份。

应用 MUST NOT 代理拦截请求或提供外部客户端安装、账号登录、聚合或用量展示。除显式发现入口外，仅适用现有官方路由规则的内置接入允许在保存时查询已有模型的能力。各协议 SHALL 支持流式文本、完整工具调用和结果回传，并提供不读取作品的连接测试。自定义接入的测试不查询或写回额度、不以手填额度为前提；仅用受限探针分别确认文本与工具往返。配置密钥 SHALL 由应用侧单独保护，不作为可读取的配置详情、工具环境、会话历史、日志或仓库内容。

#### Scenario: Configure and select distinct profiles

- **WHEN** 用户在设置中保存两条地址和协议不同的配置并重新打开应用
- **THEN** 两条配置都在设置可编辑和启用，设置展示名称、地址、协议及模型列表的额度信息，不回传密钥明文；Harness 只列出当前启用配置中的模型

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

- **WHEN** 用户编辑现有配置或填写新配置，并在保存前对某条模型点击「测试连接」
- **THEN** 应用测试表单当前的地址、该行的请求模型、协议和适用密钥，不保存、启用或修改配置。已保存的 Key 只用于同源地址，换源时可使用本次显式录入的 Key。表单后续修改会清除旧结果

#### Scenario: Test a custom profile without resolving provider limits

- **WHEN** 用户测试自定义配置的指定模型行，无论测试当前表单还是已保存配置，也不论额度留空、已填写或待修改的额度不符合保存规则
- **THEN** Writer 仅按当前配置向对应协议的模型操作发送受限的文本和工具探针，不访问模型列表或额度查询接口，不使用或校验手填额度，不保存或修改配置，也不把连接通过报告为额度有效

#### Scenario: Reuse one saved profile across novels

- **WHEN** 作者保存并启用一次有效配置，在两本新建的小说用该配置下的模型发起请求，重启应用后再次发送
- **THEN** 所有请求复用该应用级配置及所选模型行保存的能力，不需按小说重新填写密钥或识别额度；小说目录不写入供应商凭据

#### Scenario: Open the vendor presets offline

- **WHEN** 作者在离线时逐一查看厂商并点击「新建」
- **THEN** 每个厂商只出现一次，图标和名称可正常显示，地址和协议初值与表中对应项一致，可直接编辑。Key 和模型列表为空，打开、预填及返回均不发网络请求

#### Scenario: Use the common template for Gemini and Custom Vendor

- **WHEN** 作者在 Gemini 或「自定义厂商」点击「新建」
- **THEN** 地址没有预填值，默认 Chat Completions；仍可改选全部四种协议、填写地址及 Key、使用模型发现或手动添加模型。不需要外部账号登录

#### Scenario: Save a custom connection without routing by vendor name

- **WHEN** 作者在预填 Messages 的厂商内新建配置，把地址改为支持 Chat 的自定义网关，显式选择 Chat 并保存
- **THEN** 配置归属仍是开始新建时的厂商，保存和运行使用作者输入的实际地址、Chat 协议和对应凭据，而不是预设路由，也不继承该厂商未经确认的能力

#### Scenario: Compose preset operation paths and choose the corresponding credential headers

- **WHEN** 作者使用匹配的 Mistral AI Chat 或 Meta Model API Messages 预设，或从腾讯云国内 Token Plan 预设显式发现模型
- **THEN** Mistral 的生成请求走同源 `/v1/chat/completions`，Meta 的生成请求走同源 `/v1/messages` 并使用 Bearer，腾讯云的模型发现可走该模板的同源 `/plan/v3/models`。这些请求不修改存储中的基地址，也不扩大其他协议、地址或已有记录的鉴权规则

#### Scenario: Use an already supported official Messages base URL

- **WHEN** 配置填写已适配的 Claude、DeepSeek、智谱、Kimi、Qwen 或火山方舟官方 Messages 基础地址，且未显式选择 GenAI
- **THEN** 读取或保存时使用 Anthropic Messages，连接检测和运行都只追加一次 `/v1/messages`。Claude 和 DeepSeek 发送 `x-api-key`，智谱、Kimi、Qwen 和火山方舟的兼容入口使用 Bearer

#### Scenario: Preserve official OpenAI stateless reasoning in Responses

- **WHEN** 使用官方 OpenAI Responses，模型返回工具调用和推理状态
- **THEN** Writer 以无服务端存储模式请求加密推理内容，在同一运行的后续请求中回传相应原生状态

#### Scenario: Use a local Ollama profile without a credential

- **WHEN** 用户在「自定义厂商」新建配置，填写已适配的 Ollama 本机地址和已安装模型，留空 Key 保存并启用后重新打开应用并发起请求
- **THEN** 配置可以加载和使用，按 Chat Completions 发送无鉴权请求，并在同一运行中回传收到的 `reasoning` 和工具结果。显式选择 Messages 时，本机入口使用 `/v1/messages`

#### Scenario: Return the Gemini tool call signature

- **WHEN** Gemini 的 OpenAI 兼容接口在流式工具调用中返回接续所需的签名
- **THEN** Writer 在同一轮运行的后续请求中为对应工具调用原样回传签名；签名仅保留在该运行的协议状态中

### Requirement: Activate a single connection for model requests

模型设置 SHALL 在已保存的接入配置上提供「启用」操作，并明确标出当前「使用中」的配置。整个应用同一时刻至多一条配置启用，不按厂商分别启用。启用状态 SHALL 保存；切换成功后所有书的会话只提供该配置保存的模型行，不用重启。启用不修改配置内容、不查询供应商；新增或编辑配置本身不切换启用状态。

后台 SHALL 以启用配置与指定模型行的双 ID 解析新的小说会话 Run。若提交目标已停用、删除或不属于当前启用配置，或提交的思考项不在该行可用选项中，SHALL 拒绝启动且不派发模型请求；MUST NOT 自动换成另一条接入、同名模型或模型首项。在途 Run 不受启用或模型列表修改影响。设置页连接测试不受启用限制。

#### Scenario: Enable another profile without restarting

- **WHEN** 设置中已有两条配置，作者启用 B 并重启应用
- **THEN** B 是唯一显示「使用中」的配置，会话立即且在重启后仍只列出 B 的请求模型；设置可继续编辑和测试 A

#### Scenario: Reject a stale target after an activation change

- **WHEN** 一条消息的提交仍引用 A 的模型，而 worker 接受 Run 前已启用 B，即使 B 中有相同请求名
- **THEN** 不使用 A 或 B 派发此请求；侧栏报告启动失败、保留内容和附件，已启动的其他 Run 不切换模型

### Requirement: Edit a manual model catalog for every connection

各厂商（包括自定义厂商）的新建及编辑页 SHALL 共用紧凑模型表。常规窗口宽度每模型 SHALL 占一行，窄窗口可折行；包含非空「请求模型」、可选「上下文窗口」「单次最大输出」、思考等级多选下拉和行操作。作者 SHALL 能手填、编辑、测试和移除模型行。列表顺序 SHALL 保存并用于会话默认项；同配置内请求名不得重复，跨配置可同名，列表可为空。会话和实际请求 SHALL 使用该行的请求模型与所属接入。修改额度或档位不改变行 ID；替换为不同请求模型时 SHALL 保留行位置并赋予新行 ID，不继承旧模型的额度覆盖、能力、档位或后台偏好。

新行首次匹配到已知非关闭档位时 SHALL 预选这些档位，不覆盖作者后来设置的集合。作者 SHALL 可勾选档位并设置集合内的首选档或「自动」；若取消勾选首选档则回到自动。会话 SHALL 只提供该行已勾选且仍有效的显式档；自动优先选择集合内的非关闭推荐档，其次是集合首档。无有效勾选档时不增加显式选择，显示适用的自动／模型默认状态；后端仍按已知开启规则派发，而不是把「自动」当成关闭。设置和会话 MUST NOT 暴露思考开关、关闭档或其等效选项。修改不影响其他行。未知组合不得发送未确认的字段和值。

#### Scenario: Select only the options saved for the chosen model

- **WHEN** 作者在支持多个已知档位的模型行只勾选 `low` 与 `max`，并在同一配置添加另一条仅支持开关的模型
- **THEN** 第一条只出现两个已勾选的等级，按其首选档或自动规则初始化；第二条无开关或显式等级，后端派发其适用的开启字段，不继承第一条的档位

#### Scenario: Use model defaults for an unconfirmed capability

- **WHEN** 当前启用配置的请求模型无法确认任何思考映射
- **THEN** 该模型仍能选用，会话只显示「使用模型默认值」，请求省略未确认的思考控制字段，不声称已经启用思考

### Requirement: Persist model limits while saving a global model profile

保存模型配置 SHALL 按模型行解析生效额度并将配置原子持久化。仅 DeepSeek 内置接入且官方地址和协议匹配时 SHALL 在限定时间内在线查询；同一份目录响应 SHALL 逐行匹配请求模型及适用的既有别名，不借用其他模型的能力。智谱内置接入使用 Chat 协议且地址与模型构成下列组合时，模型行的基础额度 SHALL 使用官方文档对应的本地兜底，按 `1,000,000` 上下文、`131,072` 最大输出、`provider-fallback` 来源和 `not_supported` 查询状态解析。

- 标准 Chat 地址 `https://open.bigmodel.cn/api/paas/v4` 适用于 `glm-5.2`、`glm-5.3`、`glm-5.3-flash`、`glm-5.3-flashx` 和 `glm-5.3-flashx-legal`。
- Coding Plan Chat 地址 `https://open.bigmodel.cn/api/coding/paas/v4` 适用于 `glm-5.4` 和 `glm-5.3-flash`。

标准 Chat 地址上的 `glm-5.4` 等不匹配组合 MUST NOT 使用上述智谱官方本地值；未取得其他匹配额度时 SHALL 使用通用兜底。自定义配置和中转端点 MUST NOT 因同名模型使用官方额度。查询不得将凭据转发给不匹配的站点或跨源复用旧 Key，不发送作品、生成请求或原始供应商错误。供应商能力缺失、无效或查询失败 SHALL 使用当前模型行适用的兜底并显示来源，不要求另行点击检测。凭据保护或配置写入失败仍不得报告保存成功。

各接入类型 SHALL 在每个模型行提供可选的「上下文窗口」与「单次最大输出」，以 token 为单位。自定义接入保存 MUST NOT 新发起供应商查询。每项 SHALL 独立按手填、验证过的同路由供应商声明、匹配地址和协议的预设或公开条目、既有本地兜底解析；无可用来源时分别使用 `64,000` 与 `8,192`。来源与该行请求名、路由和协议必须匹配；仅匹配原厂而未识别实际网关的额度是参考，不自动提升请求预算。设置页 SHALL 标明生效值和各自来源，不把默认值写成手填项。手填值须为正安全整数，合并后的输出不得超出窗口；无效额度需定位到行和字段且不修改旧配置。既有独立输入上限不因手填值放宽，也不得超出实际上下文窗口。随后启动的 Run SHALL 使用该行保存后的生效额度。

读取既有匹配的智谱配置 SHALL 使用当前本地额度作为基础值，包括缺少能力字段或保存了旧通用兜底的配置。读取 SHALL 无须重写已保存配置。其他既有无能力字段的配置 SHALL 可用对应本地兜底加载。不在启动、建书、启用接入、切换会话模型或运行时自动查询。活动 Run SHALL 继续用启动时解析的配置。

#### Scenario: Save provider-declared limits without a second action

- **WHEN** 作者从模型厂商列表打开新建表单，填入已适配的官方 DeepSeek 地址、Messages 协议和 Key，添加多行模型后保存，待一次官方查询返回匹配条目及有效额度
- **THEN** 配置为各行保存对应模型的上下文窗口、最大输出及供应商来源并在设置页显示，不使用列表第一项替代、不生成正文、不额外要求测试连接

#### Scenario: Resolve documented limits locally for official Zhipu Chat profiles

- **WHEN** 读取或保存官方智谱 Chat 配置，分别检查标准 Chat 的五个匹配型号与 Coding Plan Chat 的 `glm-5.4`、`glm-5.3-flash`。对照包括标准 Chat 的 `glm-5.4`、Coding Plan Chat 的 `glm-5.3-flashx-legal`、其他地址和协议、自定义配置及中转端点
- **THEN** 匹配模型行未手填时使用 `1,000,000` 上下文和 `131,072` 最大输出，记录现有 `provider-fallback` 来源和 `not_supported` 查询状态，不发起能力查询。匹配旧配置读取时直接使用当前本地值，原配置文件无需重写。未手填的对照配置使用通用兜底

#### Scenario: Save with the appropriate fallback when capability discovery fails

- **WHEN** 已知官方 DeepSeek 模型查询超时、失败或返回不合法额度，或者模型无任何匹配的额度来源且未手填
- **THEN** 前者按适用的 DeepSeek 兜底 `1,048,576` 上下文和 `393,216` 最大输出保存。后者按通用兜底 `64,000` 和 `8,192` 保存。两者均标明降级，不宣称已测通写作请求

#### Scenario: Do not query official capabilities with a gateway credential

- **WHEN** 地址是中转网关、伪似官方域名，或其他与所选协议不匹配的路径，即使模型 ID 与已适配的官方模型相同
- **THEN** Writer 不向官方查询端点发送该凭据，不因模型同名套用官方额度，也不阻止有效配置按适用的本地兜底或自定义手填值保存。若合规的官方查询返回重定向，Writer 不跟随也不转发凭据，视为查询失败并使用相应兜底

#### Scenario: Replace capability data when changing a profile

- **WHEN** 用户编辑配置并保存不同模型或端点，或在旧版留下的配置上首次保存
- **THEN** 新额度按当前路由、模型和该行仍适用的覆盖与来源解析，不继承另一身份的已解析能力。保持配置 ID 与未替换行的会话引用。同源留空 Key 使用已安全保存的 Key，切到不同来源时不得自动把旧 Key 用于新查询

#### Scenario: Save independent model limits and restore defaults

- **WHEN** 用户在内置或自定义配置的模型行中只填写上下文窗口并保存，重启后重新编辑，再填写输出上限，之后清空其中一项并保存
- **THEN** 每项只在手填时使用其值，否则独立使用该目标的基础值；自定义接入不发起供应商查询。编辑表单回显手填值而不把默认值填入空字段，设置页显示每项生效值和来源。随后启动的 Run 使用对应生效值，活动 Run 的额度不变

#### Scenario: Reject invalid model limits without replacing the saved profile

- **WHEN** 配置中某模型行保存时包含非正安全整数，或合并基础值后单次最大输出大于上下文窗口
- **THEN** Writer 指出额度问题，不保存无效配置，也不自动截断数值或替换为默认值

#### Scenario: Apply a manual limit without changing another model's budget

- **WHEN** 当前启用配置有两个模型，仅第一行覆盖最大输出，第二行独立使用其基础额度
- **THEN** 在会话交替选择它们时，设置分别显示各项有效值，实际请求预算只使用所选行的额度；第一行的覆盖不作用于第二行

### Requirement: Gemini native streaming for model profiles

模型配置显式选择 Gemini 原生（GenAI）时，设置页探针和 Harness SHALL 使用同一原生适配器，以配置地址及其原有路径前缀请求对应模型的 `streamGenerateContent` SSE 操作。应用 MUST NOT 替换配置地址的源或版本前缀、自动回退到其他协议或自动尝试其他鉴权方式。请求 SHALL 使用适用的原生鉴权头，Key MUST NOT 进入 URL，且 MUST NOT 随请求重定向转发。

在 Harness Run 具有已知 GenAI 档位映射时，适配器 SHALL 把已选或自动解析的非关闭档位映射到 `generationConfig.thinkingConfig.thinkingLevel`，保留 `generationConfig.maxOutputTokens`，MUST NOT 同时发送 `thinkingBudget` 或其他协议的档位字段。没有可确认的档位映射时 SHALL 省略未确认的 `thinkingConfig` 字段。设置页探针 SHALL 保留原思考策略，不以探针成功推断网关接受该档位。

适配器 SHALL 流式输出用户可见文本，消费完整的原生工具调用，并以 `functionResponse` 回传结果。模型返回需要接续的 `thoughtSignature` 时，应用 SHALL 在同一 Run 的后续请求中按原顺序回传携带签名的原始片段，不得改写签名或跨片段合并。服务端提供的原生调用 ID SHALL 与对应工具结果配对；没有原生 ID 时，应用 SHALL 仍能将结果对应到原始调用顺序，且不伪造远端 ID。原生接续状态 MUST NOT 进入持久化 Session 历史或日志。

#### Scenario: Save and reload a custom GenAI profile

- **WHEN** 作者从厂商列表打开新建表单并选择 GenAI、添加请求模型并填写自定义请求地址，保存并启用后重新打开应用
- **THEN** 表单和 Harness 都读取 GenAI 协议，保留原地址、模型 ID、厂商归属和手填额度，且不自动查询模型列表或额度，也不改动其他配置

#### Scenario: Explicitly select GenAI for a built-in vendor

- **WHEN** 作者从 Gemini 或其他默认协议不是 GenAI 的厂商新建，显式选择 GenAI 并填写支持原生操作的地址，保存后重新打开
- **THEN** 应用保留厂商归属和 GenAI 协议，以表单的基础地址派发原生请求。下次新建的初值不依赖上一条配置

#### Scenario: Use an existing profile with only the protocol changed

- **WHEN** 作者打开已有自定义配置，仅把协议切换到 GenAI，保持地址、模型、Key 和额度不变，在保存前对原模型行点击「测试连接」
- **THEN** 探针使用该表单的新协议、原地址（包括 `/v1` 等配置前缀）、原模型和同源已存 Key，只发送受限的原生文本与工具探针，不读取作品、查询额度或保存配置；文本与工具往返的结果分别可见

#### Scenario: Replay native signed parts and parallel tool responses

- **WHEN** GenAI SSE 分块返回可见文本和多条工具调用，部分原始片段带有签名，且至少两个工具调用的名称相同
- **THEN** 文本逐段显示，工具调用收齐后执行；后续原生请求保留签名所在片段及其顺序，并按原调用顺序回传对应的函数结果，模型可以继续输出文本

#### Scenario: Distinguish GenAI tool failure from connectivity

- **WHEN** 原生文本探针成功，但原生工具调用或结果回传失败
- **THEN** 设置页报告文本连接成功、工具往返未通过，且不切换协议、地址或鉴权方式重试，也不把探针结果当作额度验证

### Requirement: Preserve existing profile identity and provider grouping

Writer SHALL 保留旧记录的配置 ID、模型行 ID、实际接入身份、请求地址、协议和适用凭据。已有明确对应关系的配置 SHALL 归入匹配厂商。无法可靠识别归属的配置 SHALL 在「自定义厂商」仍可访问、编辑、启用、检测及删除。新建以打开表单时的厂商为准，编辑不提供改归属的控件。分类迁移 MUST NOT 改变路由、鉴权、行身份或启用状态，不按名称或同名模型合并记录。普通浏览不联网。旧单模型记录逐配置映射为确定性模型行；Session 与书级偏好仍按双 ID 恢复当前启用接入内的模型。活动 Run 保持启动快照。

#### Scenario: Restore existing connections under the matching vendors

- **WHEN** 用受控记录模拟具备已知 Codex Responses、DeepSeek Messages、Antigravity GenAI 接入或兼容身份的三条配置，升级后重启并打开先前选中了启用接入的小说 Session
- **THEN** 三条记录分别在 OpenAI API、DeepSeek、Gemini；Session 仍选中原模型行。设置保留原地址、协议、额度、思考档及加密凭据，不用配置名称作为迁移键

#### Scenario: Keep an ambiguous legacy connection usable

- **WHEN** Writer 加载仅有旧客户端标签、无法确认厂商归属的自定义接入，作者从「自定义厂商」编辑并保存该接入
- **THEN** 保留原 ID、适用凭据及接入能力，并继续在「自定义厂商」显示；旧客户端标签不单独用于猜测厂商，也不要求作者重新建配置

### Requirement: Dispatch mapped thinking options for provider-scoped custom profiles

自定义配置的设置、Harness 和 Run SHALL 共享同一候选与派发规则，考虑已识别的兼容方式、实际地址、模型 ID 和生效协议。完全匹配原官方思考规则的自定义接入 SHALL 可使用静态映射，不因此获得官方保存查询权限或官方额度。以下受支持组合无需联网发现；厂商归属、旧客户端标签或目录同名不能单独确立兼容，亦不得把映射推广到其他协议。公开元数据或路由声明只能补全已有兼容方式中的字段及档位，不能定义新映射。作者 SHALL 可为未收录模型明确声明 Writer 已实现的协议兼容方式和相应白名单内的非关闭档位；声明应有明显的手动来源标记，不宣称模型或网关已验证。声明与该模型和路由绑定；地址、协议、模型变化时不得沿用失效声明。无匹配或声明时使用上游默认，不发送未经确认的字段。

| 已知接入兼容方式 | 模型 ID                      | 生效协议  | 显式选项                                | 已知默认档 | 请求字段与值                                                                      |
| ---------------- | ---------------------------- | --------- | --------------------------------------- | ---------- | --------------------------------------------------------------------------------- |
| Codex            | `gpt-6.1-sol`、`gpt-6.2-sol` | Responses | `low`、`medium`、`high`、`xhigh`、`max` | `medium`   | `reasoning.effort`，小写档位                                                      |
| Antigravity      | `gemini-4-neon`              | GenAI     | `low`、`medium`、`high`、`xhigh`        | `high`     | `generationConfig.thinkingConfig.thinkingLevel`，`LOW`、`MEDIUM`、`HIGH`、`XHIGH` |

Run SHALL 固定接受时的思考选项及映射，并将其用于主请求、正文直写、工具结果续接、读回、范围核验及符合既有资格的恢复和补派。发送端 SHALL 保持原生工具结果和思考接续片段的配对，MUST NOT 按用途或失败状态自动降档、关闭思考、重写路由或试探其他协议。请求预算、重试资格和恢复规则不变。Writer MUST NOT 把已知协议映射或连接探针报告为真实网关已采用该档位的证据。

#### Scenario: Send the chosen Codex effort through a custom Responses endpoint

- **WHEN** 作者在具有 Codex 兼容身份的 Responses 配置手填 `gpt-6.1-sol` 或 `gpt-6.2-sol`，不拉取目录，配置 `medium`、`xhigh`、`max` 后启用，在小说 Session 分别使用自动默认档或手选档发送
- **THEN** 无需发现即可勾选这三档；首请求和工具续接实际发送对应的小写 `reasoning.effort`，自动选已勾选的推荐 `medium`，并继续使用原配置地址和 Responses 协议

#### Scenario: Send the chosen Antigravity level in native GenAI requests

- **WHEN** 作者在具有 Antigravity 兼容身份的 `gemini-4-neon` GenAI 模型行勾选四个档位并逐一选择发送，收到需要工具回传的原生流式响应
- **THEN** 首请求和工具续接的 `generationConfig.thinkingConfig.thinkingLevel` 分别是 `LOW`、`MEDIUM`、`HIGH`、`XHIGH`，保留原生签名、调用身份、路径前缀及输出额度，不附加 `thinkingBudget`

#### Scenario: Do not send unconfirmed effort to a different model or protocol

- **WHEN** 作者选择模型、路由或协议不符合任何已知映射的配置，且未明确提供适用的兼容声明
- **THEN** 界面只提供「使用模型默认值」，发送时省略思考控制字段

#### Scenario: Reject an out-of-range explicit effort before dispatch

- **WHEN** 运行请求为具有 Antigravity 兼容身份的 `gemini-4-neon` GenAI 配置明确提交 `max` 等不可用的档位
- **THEN** 运行报告无效选择，不派发模型请求

#### Scenario: Reuse an exact official-route thinking mapping without changing custom limits

- **WHEN** 作者编辑原本标为自定义的接入，其实际地址匹配已知 DeepSeek Messages 静态映射且模型为 `deepseek-flash`，有手填额度，且未进行显式目录操作
- **THEN** Harness 复用相应静态思考档位及 Messages 映射，仍采用手填额度，不因思考映射改变存储的接入类型或自动查询官方目录

#### Scenario: Use an explicitly declared compatible effort for an unlisted model

- **WHEN** 作者为未收录模型在 Responses 路由明确声明适用的已实现 `reasoning.effort` 兼容方式，并勾选白名单内的非关闭档
- **THEN** 设置将档位标为手动声明，Session 只显示已勾选的有效档，发送使用其 Responses 映射；切换协议后不继承声明，不能通过自由文本指定字段或无效档

#### Scenario: Do not silently lower the selected effort after a rejection

- **WHEN** 自定义网关拒绝所选档位，或所选档位下的请求进入符合既有条件的恢复路径
- **THEN** 网关拒绝时 Writer 报告实际错误；只有符合现有规则时才补派。实际补派保持同一个档位和协议，不切换到模型默认值或较低档位
