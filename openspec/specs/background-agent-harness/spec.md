# Background Agent Harness Specification

## Purpose

规范本地桌面 Harness 的模型配置、协议适配、会话生命周期、异步任务及文件反馈。小说和普通工作目录共用运行能力，界面切换不会中断任务。

## Requirements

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

### Requirement: Edit a manual model catalog for every connection

各厂商（包括自定义厂商）的新建及编辑页 SHALL 共用紧凑模型表。常规窗口宽度每模型 SHALL 占一行，窄窗口可折行；包含非空「请求模型」、可选「上下文窗口」「单次最大输出」、思考等级多选下拉和行操作。作者 SHALL 能手填、编辑、测试和移除模型行。列表顺序 SHALL 保存并用于会话默认项；同配置内请求名不得重复，跨配置可同名，列表可为空。会话和实际请求 SHALL 使用该行的请求模型与所属接入。修改额度或档位不改变行 ID；替换为不同请求模型时 SHALL 保留行位置并赋予新行 ID，不继承旧模型的额度覆盖、能力、档位或后台偏好。

新行首次匹配到已知非关闭档位时 SHALL 预选这些档位，不覆盖作者后来设置的集合。作者 SHALL 可勾选档位并设置集合内的首选档或「自动」；若取消勾选首选档则回到自动。会话 SHALL 只提供该行已勾选且仍有效的显式档；自动优先选择集合内的非关闭推荐档，其次是集合首档。无有效勾选档时不增加显式选择，显示适用的自动／模型默认状态；后端仍按已知开启规则派发，而不是把「自动」当成关闭。设置和会话 MUST NOT 暴露思考开关、关闭档或其等效选项。修改不影响其他行。未知组合不得发送未确认的字段和值。

#### Scenario: Select only the options saved for the chosen model

- **WHEN** 作者在支持多个已知档位的模型行只勾选 `low` 与 `max`，并在同一配置添加另一条仅支持开关的模型
- **THEN** 第一条只出现两个已勾选的等级，按其首选档或自动规则初始化；第二条无开关或显式等级，后端派发其适用的开启字段，不继承第一条的档位

#### Scenario: Use model defaults for an unconfirmed capability

- **WHEN** 当前启用配置的请求模型无法确认任何思考映射
- **THEN** 该模型仍能选用，会话只显示「使用模型默认值」，请求省略未确认的思考控制字段，不声称已经启用思考

### Requirement: Discover models for the current profile draft on demand

新建和编辑接入时，作者 SHALL 可用当前表单的请求地址、协议和适用 Key 点击「选择模型」或刷新，且不必先填模型、保存或启用配置。目录 SHALL 支持搜索、多选并追加到草稿；已添加项 SHALL 去重，未返回的手填项不得因刷新被删除。每一行的请求模型 SHALL 可从同一目录单选替换，也可直接输入。目录选择器 SHALL 展示模型请求 ID 和选择／已添加状态；上下文窗口、最大输出、思考档位及其来源不在目录选择器的模型行中作为说明文案展示。目录元数据 SHALL 继续用于原有额度计算及来源区分，思考档位 SHALL 继续按已确认能力计算，不因目录提示新增映射。手填额度和已配置档位不被刷新覆盖。

发现 SHALL 由应用后端以有界的只读请求按生效协议访问当前接入的目录；仅允许适用的同源路径，使用协议正确的鉴权，MUST NOT 追随重定向或把已存 Key 用到不同源。更改草稿地址、协议或 Key，或关闭草稿后，之前的目录结果和迟到响应 MUST NOT 应用。发现 MUST NOT 保存或启用接入、读取稿件、进行生成或工具探针。公共目录的数据补充 SHALL 与接入查询分开，不发送 Key、私有地址、模型清单或作品。认证失败、超时、无目录和无网络时 SHALL 保留手填和现有草稿，且错误不得带出凭据或原始供应商响应。

#### Scenario: Add multiple models and replace one from the same results

- **WHEN** 作者在未保存的有效草稿内点击选择，在返回目录中确认添加两个模型，再从某行选择器换成第三个模型
- **THEN** 目录按模型 ID 和选择状态显示可选项，两个选择按序加入；替换保留位置但清除上一模型的专属设置并重算新模型能力。其他行不变，取消编辑不修改已存配置

#### Scenario: Keep directory capability data available to the form

- **WHEN** 目录结果包含上下文窗口、最大输出或思考档位来源信息，作者添加或替换一个模型
- **THEN** 选择器不在模型行中显示这些说明文案，但表单继续按原规则计算额度占位值、区分来源，并保留已确认的可用思考档位

#### Scenario: Ignore stale discovery and keep manual entry available

- **WHEN** 作者用已存 Key 发起发现，在返回前更换协议、凭据或改到另一来源，或者新目录查询失败
- **THEN** 旧响应不进入当前草稿；跨源查询未显式提供新 Key 时不派发；手填和已配置模型仍可编辑，现有接入和启用状态不变

#### Scenario: Keep discovery separate from ordinary use

- **WHEN** 作者打开配置页、编辑模型、切换启用接入、进入会话或按原有方式进行连接测试
- **THEN** 不自动拉取模型目录，测试仅针对指定模型，已知本地能力和模型手填可用；既有官方 DeepSeek 保存查询仍按原规则执行

### Requirement: Use a compact in-field composer control surface

Harness Composer SHALL 将待发送附件、文本输入和底部操作放在同一个可识别的输入框区域内。附件按钮、模型／思考合并按钮和发送按钮（运行中为停止按钮）SHALL 位于该区域的底部工具栏；附件卡片 SHALL 位于文本区域上方但仍在该区域内。错误、诊断 ID、工作区不可用和缺少模型告警 SHALL 保持在该区域外的提示位置。

模型／思考合并按钮 SHALL 使用当前配置的真实模型 ID 作为可见模型文本，并显示当前思考等级摘要。按钮文本过长时可以视觉省略，但完整模型 ID SHALL 保留在无障碍名称或提示中。点击按钮 SHALL 打开一个可键盘操作的 Popover，其中分别提供当前启用配置模型行和目标模型有效思考选项的选择。切换模型不得沿用目标模型不支持的思考选项。

Composer SHALL 隐藏可见的「Enter 发送 · Shift+Enter 换行」提示，但 textarea 仍 SHALL 通过无障碍描述提供该键盘行为。Enter、Shift+Enter、IME 合成、附件移除、发送失败保留草稿以及成功发送后的清空行为 SHALL 保持现有语义。

#### Scenario: Show the compact model and thinking summary

- **WHEN** 当前启用配置存在可用模型并且 Composer 处于可发送状态
- **THEN** 输入框内部工具栏显示附件按钮、一个包含真实模型 ID 和思考等级摘要的合并按钮，以及右侧发送按钮；输入框下方不再显示独立模型下拉框、独立思考等级下拉框或可见键盘提示

#### Scenario: Change model and thinking level from one Popover

- **WHEN** 作者打开模型／思考合并按钮，在 Popover 中选择另一模型，再选择该模型支持的思考等级
- **THEN** Composer 更新合并按钮摘要和本地模型偏好，发送时使用新模型与新思考等级；目标模型不支持的旧思考等级不再显示或派发

#### Scenario: Keep controls reachable with attachments and a narrow window

- **WHEN** 作者附加多个文件并将窗口调整到最小支持尺寸
- **THEN** 附件卡片可在输入区域内移除，textarea 和发送／停止按钮仍可到达，消息区和工作区不因工具栏移动而产生页面级滚动

#### Scenario: Keep the no-model composer editable

- **WHEN** 没有启用配置或当前配置没有模型，作者打开会话并输入文本
- **THEN** textarea 可编辑，附件按钮仍可用，合并模型／思考控件禁用，发送尝试仍按缺少配置规则显示告警

#### Scenario: Preserve keyboard and IME submission behavior

- **WHEN** 作者在 Composer 中使用中文输入法合成文字、按 Shift+Enter 换行，或在非合成状态按 Enter
- **THEN** 合成期间和 Shift+Enter 不发送；非合成状态的单独 Enter 仍提交一次，且不因隐藏可见键盘提示改变原有行为

### Requirement: Grow the novel session composer within a bounded height

小说会话的消息输入区 SHALL 从约三行的默认高度开始，按当前宽度下的实际显示行数向上伸缩，包含自动折行、显式换行和粘贴的内容。空间充足时 SHALL 最多显示约六至七行，矮窗口或侧栏空间不足时 SHALL 提前停止扩展。到达上限后 SHALL 允许在输入区内纵向滚动，底部工具栏 MUST NOT 随文本滚动。

输入区高度变化 SHALL 保留消息区原有的底部跟随或历史阅读状态，MUST NOT 改变草稿内容、附件、键盘提交或输入法合成行为。

#### Scenario: Grow on wrapped text and shrink on deletion

- **WHEN** 作者在高度充足的窗口中输入一两行短消息，继续输入不含换行符的中文使其折为四行，再按 `Shift+Enter` 换行
- **THEN** 短消息时输入区保持默认高度，超过三行时随内容向上增高，新行可见，工具栏位置不变且消息未发送
- **AND** 将草稿删回一行时，输入区恢复默认高度

#### Scenario: Scroll a long paste without moving other areas

- **WHEN** 作者粘贴远超上限的长文，继续追加内容，再用滚轮查看输入区开头和末尾
- **THEN** 输入区不再增高，全文可滚动查看，滚到边界后继续滚动也不带动对话、稿件或根页面

#### Scenario: Reflow an unsent draft with the sidebar

- **WHEN** 作者给草稿附加文件，缩窄侧栏使正文折出更多行，再调宽、关闭并重新打开侧栏
- **THEN** 输入区在上下限内随折行增高或收缩，重新打开时按当前宽度显示同一草稿和附件

#### Scenario: Keep the minimum window usable during review

- **WHEN** 最小支持窗口中同时显示长对话、待审清单、多个附件和超长草稿
- **THEN** 消息仍可滚动，待审操作和附件移除仍可到达，输入区及发送或停止按钮可见可用，工作区不出现页面级滚动

#### Scenario: Follow the end only when already following

- **WHEN** 作者在长对话底部输入并删除多行草稿，然后上翻到跟随阈值之外重复操作
- **THEN** 第一次伸缩时最新消息的末尾保持可见，第二次伸缩时原先正在阅读的消息保持原位，不跳回最新消息

#### Scenario: Reset height only after successful submission

- **WHEN** 作者提交已扩展的草稿，启动请求被拒绝，随后在相同窗口重试并获接受
- **THEN** 首次失败后保留草稿、附件及内容所需的高度；重试成功后清空草稿和附件，输入区立即恢复默认高度，无需等待回复完成

### Requirement: Keep the composer usable without a configured model

没有启用接入、或启用接入没有模型时，输入框内的模型与思考等级合并控件 SHALL 显示为可识别的禁用状态并提供无障碍名称，不提供可展开的下拉。输入框 SHALL 继续可编辑；单纯打开会话时 MUST NOT 弹窗或显示要求作者设置的告警。

存在非空正文且其他提交条件正常时，点击发送或按未修饰 Enter SHALL 在输入框上方显示本地化告警。未启用时提示先在设置中启用模型配置，已启用但无模型行时提示先在当前配置中添加模型。提交 MUST NOT 创建 Session、附加消息、发起请求或清空草稿与附件。配置恢复可用后 SHALL 清除该告警并允许发送同一草稿。加载或读取错误不得被误报为未配置。

#### Scenario: Warn only after attempting to send without an active connection

- **WHEN** 作者在从未配置或有多条但均未启用的状态打开会话、输入文字，再按 Enter 或点击发送
- **THEN** 打开和输入时不告警；输入框内显示一个禁用的模型／思考合并控件；两种提交方式都在输入框上方提示启用配置，不创建会话、不触发请求且保留草稿与附件

#### Scenario: Distinguish an enabled connection with no models

- **WHEN** 作者启用空模型列表的配置，或删除当前接入下最后一个模型，并尝试发送非空消息
- **THEN** 接入仍显示「使用中」，输入框上方提示添加模型。加回有效模型后合并控件和发送恢复可用，同一草稿可继续提交

### Requirement: Hard-delete one saved model profile

应用 SHALL 按配置 ID 从本地持久化存储移除目标配置、其模型列表及保存的加密 API Key，不保留软删除记录或撤销入口。删除 SHALL 保留其余配置及顺序；删除启用配置时 SHALL 同时清空启用指针，不自动启用其他配置；MUST NOT 请求供应商、移除会话或改写其历史。只有持久化成功后 SHALL 报告成功并更新配置列表。持久化失败时配置与其凭据 SHALL 仍可使用。

已启动的 Harness Run SHALL 继续使用启动时解析的接入、凭据、模型和能力。删除成功后的新请求 MUST NOT 解析或使用已删 ID。AI 侧栏 SHALL 继续按已有的会话模型回退规则展示可用配置，自动续写 SHALL 继续按小说最近会话的规则决定是否可用，不因删除自行换用全局默认模型。

#### Scenario: Remove only the requested profile and its credential

- **WHEN** 用户删除同一供应商的两条已保存配置中的一条，然后重启应用
- **THEN** 按各自 ID 区分配置；本地存储中不再有目标记录及其加密 Key，另一条仍可在设置中管理和启用，已删除 ID 不能再用于发起请求

#### Scenario: Delete a profile used by a session or active run

- **WHEN** 用户删除当前启用、被已有会话记住且已启动的 Run 正在使用的配置
- **THEN** 会话历史保留，在途 Run 不因删除而停止；AI 侧栏后续显示无可用模型，直到启用有模型的配置；自动续写不为已删配置发起请求，也不自动改用全局默认项

### Requirement: Global panel, directory-bound sessions and run options

应用 SHALL 只在小说编辑页提供「AI」侧栏入口和 `Ctrl+Alt+I`。侧栏顶部 SHALL 将历史、新建 `+` 和关闭控件放在右侧，并移除「本地协作」「Harness」标题及历史页内的重复新建按钮。侧栏及关闭控件 SHALL 提供使用「AI」命名的无障碍名称。

侧栏 SHALL 只查询、创建、切换和删除当前 `bookId` 对应的 Session，小说同名时按 ID 区分。打开侧栏时，SHALL 基于当前小说成功加载的完整会话列表判断是否为空。空历史 SHALL 直接显示「新会话」和输入区。已有历史且尚未选择视图时 SHALL 显示会话历史。关闭侧栏前正在查看的当前小说会话 SHALL 可在重新打开时恢复。历史搜索 SHALL 只按会话名称做归一化子串匹配，搜索框 SHALL 显示「按会话名称查找」。零匹配 SHALL 留在历史视图并显示「没有匹配的会话」。

打开空历史的侧栏和点击顶部 `+` SHALL 使用同一个新会话输入界面。具备提交条件并选定可用模型时，提交首条消息 SHALL 创建持久化 Session 并用其 ID 启动本轮。创建成功但启动被拒绝时 SHALL 保留输入、参考文件和已取得的会话 ID，允许向同一会话重试。小说 Session SHALL 固定绑定创建时的作品 ID，后台 SHALL 从当前书库解析该作品的实际工作目录。运行、工具和移入回收站时的运行清理 SHALL 使用同一个实际目录。普通目录 Session SHALL 固定绑定创建时的绝对目录。待删恢复和旧会话清理由会话生命周期规则处理。回收站中的小说 Session SHALL 保留历史，在发起运行时报告作品不可用；恢复小说后可按原 Session ID 重新打开会话，不自动发起运行。其余作品不可用的小说 Session SHALL 保留可读历史和既有缺失标记，并在发起运行时报告作品不可用。书库完成小说永久清理后 SHALL 移除该小说的会话。离开编辑页 SHALL 关闭侧栏，已开始的运行由后台继续持有。旧普通目录 Session SHALL 保留后端存储。标题 SHALL 源于该 Session 第一条已保存的非空作者消息，规整并限定显示长度，后续消息不改名。

发送前 SHALL 支持在当前启用配置的模型列表中选模型、选择该行可用的思考选项及参考文件。首次选择模型或切换后 SHALL 按该行的默认规则初始化思考项，不沿用其他模型的思考选择。已接受的 Run SHALL 固定接入、实际模型、额度、思考选项与映射、目录及附件。Harness SHALL 以同一个自然语言发送入口处理讨论和任务。界面及发送请求 MUST NOT 要求对话、单章、整书或继续工作流的模式参数。选中章节如传入，只作为该绑定作品的当前上下文。

#### Scenario: Open the Harness only for the current editor

- **WHEN** 用户在书库或设置页按快捷键，或从一本书的编辑页切到另一本同名小说的编辑页再打开侧栏
- **THEN** 书库和设置页都不打开侧栏，新侧栏仅使用当前小说的 Session，旧书的运行继续

#### Scenario: Open the sidebar while session history is loading

- **WHEN** 用户打开侧栏时，当前小说的首份会话快照尚未返回
- **THEN** 侧栏在等待时显示加载状态，收到快照后按完整会话列表打开历史或新会话，读取失败时显示错误

#### Scenario: Start typing in a novel with empty history

- **WHEN** 用户用「AI」或快捷键打开没有已保存会话的小说侧栏
- **THEN** 可直接看到「新会话」的输入区。作者可以主动浏览空历史。未发送便关闭和重新打开时，历史仍为空，重新打开后可直接输入。无可用模型时输入区仍可以输入，且不主动弹出设置提示

#### Scenario: Create a session on its first send

- **WHEN** 用户在已有历史的小说中点击顶部 `+`，有可用模型时完成输入并发送首条消息
- **THEN** 显示与空历史默认打开时相同的新会话界面。发送前历史保持原条目，发送时为当前小说创建一条会话并用该会话启动本轮

#### Scenario: Retry a rejected first send

- **WHEN** 首次发送已创建会话并取得 ID，但启动被拒绝，作者修正问题后再次发送
- **THEN** 侧栏保留输入及参考文件、显示启动错误，并使用已取得的会话 ID 重试

#### Scenario: Search current novel history by session name

- **WHEN** 当前小说有会话，用户先输入匹配会话名称的片段，再输入仅出现在会话目录中的片段
- **THEN** 第一次显示名称匹配的会话，第二次在历史页显示「没有匹配的会话」

#### Scenario: Name sessions from the first author input

- **WHEN** 用户在同一本书开启两个 Session，发送不同的首条消息，随后继续对话或重启应用
- **THEN** 两者显示可区分的首条作者输入标题，不使用共同的书名或之后的消息重命名，旧 Session 也能按历史推导标题

#### Scenario: Select a model, effort and referenced file

- **WHEN** 用户在侧栏中用启用配置里的一个模型开始一轮，附加一份有效的本地文件，再在运行中切换页面和启用配置
- **THEN** 本轮只按发起时的接入、模型、额度、思考选项及映射、工作目录和附件运行，后一轮才应用新选择。缺失的当次所选文件等既有选择错误仍在发送前报告；有效的本地文本仅超过内联正文大小时，作为引用接受，不因此拒绝发送

#### Scenario: Discuss a book without writing any files

- **WHEN** 用户在绑定小说的侧栏发送「先聊聊怎么把《奥德赛》改编成十章小说，别写文件」
- **THEN** 不需要选择对话模式。Agent 提供建议，不执行写入，不启动整书生成

#### Scenario: Resume a novel session after relocating its book

- **WHEN** 原小说和旧会话历史复制到新数据目录，且旧会话记录仍指向旧书库
- **THEN** 继续同一 Session 时保留原作品 ID、会话 ID 和消息，运行与工具使用当前书库的作品目录作为工作目录，即使旧目录依然存在

#### Scenario: Preserve ordinary and unavailable session bindings

- **WHEN** 新目录加载无作品 ID 的普通目录会话，或加载作品暂不可用且不满足启动清理条件的小说会话
- **THEN** 普通目录会话仍使用原绝对路径。小说会话的历史可读，企图继续运行时报告作品不可用，即使旧路径依然存在

#### Scenario: Move and permanently purge a relocated book with an active session

- **WHEN** 一个已搬迁的小说 Session 正在运行，用户从当前书库删除对应作品，之后在回收站确认清理
- **THEN** 系统先停止该作品的活跃运行并将作品移入回收站，保留所有关联会话及其历史
- **AND** 确认清理后，系统按作品 ID 硬删除关联会话，包括仍记录搬迁前工作目录的会话，再删除回收站中的作品目录，不删除搬迁前的目录

#### Scenario: Switch between models with different thinking options

- **WHEN** 作者从勾选了 `max` 的模型行切换到另一条只能开启思考的模型行，或切换到能力未知的模型行
- **THEN** 选择器不沿用 `max`，只呈现目标模型行的有效档位或不可调状态；只能开关的模型由后端开启，能力未知时不发送未经确认的字段

### Requirement: Persist local attachment references with author messages

成功接收作者消息时，会话 SHALL 与该条消息保存本次附件的稳定引用和显示文件名，该引用在本机解析为作者所附原文件的路径。聊天 SHALL 在对应的作者文字上方渲染可操作的文件卡片；重新打开应用或会话时仍可查看。未发送的附件仍能移除，启动被拒的输入及附件仍能重试；无附件的旧消息无需迁移。不因相同文件名而混用不同引用。

有效的大本地文本 SHALL 能作为引用发送，不在入口读取和发送整个文件。小文本仍可作为当次参考；持久会话不复制附件正文，也不因打开会话或附件存在而自动派发。后续仅在作者明确引用或接续对应任务时按会话引用重新取得需要的数据。会话持久引用 SHALL 可独立于模型历史投影取用；附件记录或获取数据不授予修改权限，也不成为其它任务的运行前置条件。

点击卡片 SHALL 通过桌面桥接打开原文件所在的 Windows 资源管理器目录并选中文件，不用默认编辑器打开文件本身。路径不可用时 SHALL 保留卡片并明确提示，不擅自定位同名文件。附件内容与原路径不写入诊断日志。

#### Scenario: Retain a large text reference without uploading the file

- **WHEN** 作者附上超过现有内联额度的大 UTF-8 文本并发送，然后重开同一会话
- **THEN** 消息按原顺序出现，文件名卡片仍在该消息上方；启动不因文件的内联大小被拒绝，模型和会话日志没有该文件全文，工具仍能从引用定向读取所需文本

#### Scenario: Reveal the original file or explain that it is unavailable

- **WHEN** 作者激活历史消息上的附件卡片，两个历史附件可能同名，或其中一个附件已移走
- **THEN** 存在的附件在资源管理器定位并选中原文件，不启动编辑器；失效的卡片仍在并说明原路径不可用，不打开其它文件

#### Scenario: Leave unrelated conversation independent of a stale attachment

- **WHEN** 同一会话以前附过文件，文件后来不可用，作者发送无关任务且没有重新附加或引用它
- **THEN** 旧卡片仍可见，当前消息照常运行，不读取旧附件，也不把旧附件自动作为本轮参考

### Requirement: Read author attachments on demand by session reference

主 Agent SHALL 能按当前会话已保存的作者附件 ID 发现并按需读取 UTF-8 文本的有界原文页，支持按位置翻页或以字面词定位相关选段。结果 SHALL 区分实际原文、可回读的选段引用、下一位置以及真正读到末尾；尚未查完时不报告全文无匹配。选段引用 SHALL 标识实际返回的完整字符范围及该段指纹，不以显示名或搜索预览替代原文。读取 SHALL 支持既有的取消行为，不要求一次加载、发送或持久化整份大附件。

解析 SHALL 使用原作者消息上的同会话引用，独立于模型历史投影；当前会话以外的 ID 或本机路径不能代替该引用。原文件不可读或旧选段已变化时 SHALL 返回可识别的取材结果，不默默采用同名文件或把新片段冒充为旧片段。附件原文、查询词及原路径不写入诊断。新增能力 MUST NOT 改变历史压缩、模型派发或写作调度的通用策略，不因旧附件存在、加载 Skill 或打开会话而自动读取。

#### Scenario: Locate an excerpt well beyond the inline region of a large text

- **WHEN** 作者明确以一份超过内联额度的 UTF-8 文件为参考，所需原文在文件后部
- **THEN** 只读工具可凭附件 ID 和位置或查询返回真实选段及可继续的位置，UTF-8 多字节字符与选段范围一致；未搜索完时可续查，不把文件全文放进模型请求或持久会话

#### Scenario: Resolve the original attachment after old tool turns are removed

- **WHEN** 同一会话有两个同名附件，相关的旧工具往返已从出站上下文移除，作者仍在使用其中一个来源
- **THEN** 按原作者消息的 ID 找到并定向读取正确文件；不依赖旧工具文本，也不按最新或同名附件替换

#### Scenario: Report an unavailable or changed excerpt without substituting another source

- **WHEN** Agent 取用的附件已移走、删除，或原指定范围的文字已改变
- **THEN** 工具区分原引用不可用或选段已变化，不返回代替文本冒充该原文；未选择该来源的会话操作照常运行

### Requirement: Remember the selected model configuration for each novel session

AI 侧栏 SHALL 按 `bookId` 在本机保存一份供该书所有已保存 Session 和新会话共用的模型与思考等级偏好，不按 Session 分别记忆。作者在输入框明确选择模型或档位时 SHALL 立即更新该书选择，无需发送。成功启动 Run 时 SHALL 记住这次使用的选择，除非作者已做出较新的选择。切换 Session 或删除某条 Session 不改变本书偏好；不同作品（包括同名作品）按 ID 隔离。

恢复时 SHALL 仅在当前启用配置中按配置 ID 和模型行 ID 匹配本书记住的模型，不按请求模型同名匹配。没有匹配项时 SHALL 显示当前启用配置的首模型及其默认档位；没有可用项时按输入区禁用规则处理。匹配模型时，只恢复仍有效的思考等级；已保存档位缺失或失效时使用该行默认档位。明确选择另一模型时 SHALL 从目标模型的默认档位开始。不因打开会话、切换启用配置、读取失败或显示回退值而改写本书偏好，也不把显示的回退值当作已确认的后台模型。旧记录优先承接本书最后确认的模型，其次承接旧的最近选择；不会在打开历史 Session 时恢复逐会话的旧值。

创建 Session 或等待启动回复期间的较新选择 SHALL 留给下一条消息。当前提交仍使用提交瞬间的接入、模型和档位。如果接入在 Run 接受前已失效，SHALL 报错并保留草稿与附件，不把请求转发给其他模型。已经接受的 Run 不受之后的配置、模型或档位切换影响。

#### Scenario: Share a selection across all sessions of one book

- **WHEN** 作者在同一小说的会话甲中选定模型和非默认档位，打开已有会话乙或新会话，随后返回书库并重新进入该作品，或重启应用
- **THEN** 同书每个会话都显示最新保存的同一模型和档位，下一次发送使用它们；打开其他小说（包括同名小说）不会继承该选择

#### Scenario: Preserve the next choice while submitting the first message

- **WHEN** 作者提交新会话首条消息后，在创建 Session 或启动回复期间为本书改选模型或档位
- **THEN** 本轮按提交时的模型与档位启动，较新选择仍用于同书所有会话的下一条消息；若启动被拒，草稿、附件及已取得的 Session ID 保留用于重试

#### Scenario: Resolve stale preferences after a model edit

- **WHEN** 已记住的档位不再属于模型行的有效档位，或该模型行被删除或替换
- **THEN** 档位失效时显示原有效模型行的默认档位；行失效时显示当前启用配置的首模型及默认档位，不派发过期档位，没有可用模型时禁用合并控件

#### Scenario: Switch the active connection while a run is active

- **WHEN** 作者在接入 A 的 Run 正在执行期间去设置启用接入 B，再回到该会话，本书记住的选择仍属于 A，且 B 有一条或多条模型（可与 A 同名）
- **THEN** Composer 显示 B 的首模型及其默认档位，已有 Run 仍按 A 的快照继续；下一次提交才使用当前 Composer 选择。如果只查看回退而未改选或发送，重新启用 A 可以恢复原选择

### Requirement: General multi-step agent loop with local tools

后台 SHALL 支持不依赖小说结构的多步 Agent 循环，包含文件列表、文本搜索、文件读取、创建或覆盖、局部编辑、删除和命令执行。工具 SHALL 能在所选普通目录执行实际的文件和代码任务，而非只生成建议，不要求逐次审批或使用工具沙箱。命令须有工作目录、退出结果、超时、输出边界和取消；工具和模型错误 SHALL 产生可见结果而非无期限挂起。

主 Agent 和委派子任务的共享循环 MUST NOT 仅因单条完整模型回复包含的工具调用数量而拒绝、截断、拆分或请求重取。调用 SHALL 按现有顺序和工具规则处理，结果与原调用配对，并继续服从既有取消、上下文预算、运行窗口及恢复规则。同一回复内出现重复调用 ID 时，Harness SHALL 在执行前拒绝该回复的整批调用，明确报告 ID 重复，不改写 ID、不执行部分调用，也不为此重取回复。

#### Scenario: Edit and test code in an ordinary folder

- **WHEN** 用户选择没有任何小说元数据的本地示例代码目录并指示 Harness 修改一个文件并运行测试
- **THEN** 模型可经过搜索、读取、编辑和命令执行等多步工具往返，实际文件和测试结果反映这次任务

#### Scenario: A tool errors or a command hangs

- **WHEN** 命令超时或工具输入无效
- **THEN** 运行器生成可诊断的结果供模型或用户处理，不挂住界面和另一个工作区；达到运行边界时明确结束该轮

#### Scenario: A valid reply contains more than the former tool count limit

- **WHEN** 主 Agent 或委派子任务收到一条完整回复，共含 30 个合法且 ID 各异的调用，未触发取消或其他已有边界
- **THEN** 全部调用按回复顺序各执行一次；在正常后续工具往返中按原 ID 配对结果并应用既有上下文预算，不因数量额外派发模型请求或增加提示

#### Scenario: A reply reuses a call ID within the batch

- **WHEN** 一条回复内有两个调用使用同一 ID，即使数量低于原上限且其中含写操作
- **THEN** 整批零执行、零提交，反馈明确指出 ID 重复而不是数量超限；不重取，并保留此前已提交的成果

#### Scenario: The author stops while a large batch is executing

- **WHEN** 作者在较大的有效批次执行期间停止 Run，仍有尚未启动的调用
- **THEN** 未启动的调用不再执行，也不再派发后续模型请求；已提交成果按现有取消语义保留

### Requirement: Discover and activate built-in writing skills on demand

小说会话 SHALL 提供 `skill_search` 和 `skill_load`。检索按已注册目录给出候选的简要用途；加载 SHALL 支持直接使用已知注册名，仅提供所选 Skill 的指令。主 Agent SHALL 能在同一 Run 按需选择并加载 Skill；实际随模型请求派发才算送达，不能把检索或加载结果当作派发。

`generate-novel` SHALL 指导全书规划和分步交付。Skill、检索排名、附件和旧工具记录 MUST NOT 启动任务、授予写入权限，或成为受管工具的前置门槛。Harness MUST NOT 以专用任务模式、固定整书阶段机、提示词匹配或包装该阶段机的工具来执行整书。

#### Scenario: Load an applicable writing skill directly

- **WHEN** 主 Agent 处理长篇任务并以已知注册名加载 `generate-novel`
- **THEN** 不需要先检索或登记范围，指引在实际派发后可供 Agent 使用；加载本身不写稿，也不限制或强制下一步

#### Scenario: A valid write does not require skill delivery

- **WHEN** 作者直接要求保存一份大纲或主体，主 Agent 未加载 Skill 就发出合法的受管调用
- **THEN** 工具执行并返回实际写入结果，不要求先加载或派发指引

#### Scenario: Unknown skills and ordinary directories do not start writing

- **WHEN** 模型请求未注册的 Skill、提供任意文件路径，或当前为普通目录会话
- **THEN** 未注册指令不会被读取或执行，普通目录不会因该请求装配小说工具或启动写作

#### Scenario: A task discovers and uses a built-in skill in the same run

- **WHEN** 小说会话需要一项能力，主 Agent 先用 `skill_search` 查找适用的 Skill，再选择其中一项
- **THEN** 候选仅列出相关的已注册 Skill 和简要用途。同一 Agent Run 按已选注册名加载该 Skill，后续模型请求收到指令后，主 Agent 按现有规则使用小说工具。用户不需要选模式、手工指定 Skill 或审批每一步

### Requirement: Bounded loading of long built-in Skill instructions

小说会话的 `SkillCatalog` SHALL 支持加载已注册内置 Skill 的完整非空正文，去除元数据及首尾空白后最多 64,000 个 UTF-16 代码单元。超出上限 SHALL 拒绝而不是截断后作为加载成功；仅放宽正文长度，不改变名称白名单、检索元数据约束、通用工具结果限制或配置的模型请求预算。加载成功与实际派发 SHALL 分开报告。

#### Scenario: Load the complete body of a long registered Skill

- **WHEN** 小说会话加载有效且已注册的 Skill，其正文长于 20,000 且不超过 64,000 个 UTF-16 代码单元
- **THEN** 返回完整正文，包括原来上限以后的内容；不把资源读取等同于模型已收到指令

#### Scenario: Reject oversize content and unregistered paths

- **WHEN** 已注册 Skill 的正文为 64,001 个 UTF-16 代码单元，或调用方用未注册的文件路径尝试加载
- **THEN** 分别按现有 Skill 错误处理，既不返回截断指令，也不从任意路径加载文件

### Requirement: Background ownership and recoverable sessions

后台 SHALL 独立持有活跃运行与 Session，支持消息和运行状态流、历史持久化、在仍运行的应用内接回任务，以及重启后阅读历史。关闭面板、切换页面、切换 Session 或重载渲染界面 SHALL 不取消运行。同一本小说的不同 Session SHALL 可以同时拥有活跃 Agent Run，每个 Session 最多一个活跃 Run；普通目录会话 SHALL 保持现有的按绑定目录互斥。整书任务使用同一运行和停止机制；应用完全退出或后台终止导致的未完成运行 SHALL 标为中断，不自动执行未确认完成的命令或文件写入。

#### Scenario: Navigate away while a novel task is running

- **WHEN** Agent 在小说 A 新增主体并开始续写一章，用户关闭 Harness、回书库新建小说 B，再返回小说 A
- **THEN** A 的 Session 是同一次运行，新主体在列表中，正在生成的章节可重新接上当下预览，并在完成后读取已保存正文

#### Scenario: Reconnect after missing events

- **WHEN** 渲染界面重载或事件游标落后于保留窗口
- **THEN** 界面从后台取得最新文档、消息、状态和活跃预览快照，再接后续更新，不重复应用旧事件或启动第二次任务

#### Scenario: Recover a missed file notification while the current view stays open

- **WHEN** 当前作品的文件变更通知未到达界面，而后续 Run 状态的事件序号显示有缺口
- **THEN** 系统重新读取当前作品和运行快照，不需要切页或重新聚焦即可看到落盘的变更

#### Scenario: Run two sessions in the same novel

- **WHEN** 小说 A 的 Session 1 正在执行任务，作者从同一本书的 Session 2 发送任务
- **THEN** 两个 Run 同时推进，各自保持消息、工具结果和运行状态；切换会话不取消任一 Run，停止 Session 1 不停止 Session 2

#### Scenario: Reject a second run in the same session

- **WHEN** 同一个小说 Session 已有活跃 Run，又收到一次发送请求
- **THEN** 系统明确报告该会话正在运行，不启动第二个 Run，也不影响同书其他 Session

#### Scenario: Keep ordinary work directories exclusive

- **WHEN** 一个普通目录会话的绑定目录已有活跃 Run，另一个普通目录会话向同一目录发送任务
- **THEN** 后到的会话收到目录忙提示；绑定其他目录的任务仍可运行

#### Scenario: App restarts after interruption

- **WHEN** 应用在一次运行未完成时完全退出，随后重新启动
- **THEN** 可以重开已保存的 Session，运行显示中断，已提交的文件保留，未完成的工具操作不自行重放

### Requirement: Reject cross-session writes to an occupied manuscript document

小说 Session 的 Writer 受管写入 SHALL 以实际文档为占用单位，同一文件的正文、属性及删除共享占用。明确目标的生成或润色 SHALL 在请求正文前占用该目标；直接修改 SHALL 在开始写入操作时尝试占用。不以启动 Run、选中章节、读取稿件或只读分析作为占用。异会话占用存在时，后到的写入 SHALL 立即收到可区分的占用结果，报告目标文档、占用会话及写入中或待审等原因。系统 MUST NOT 等待释放后自动执行、自动重试、用其他工具绕过或把该项记为已保存。主 Agent 正常回报时 SHALL 告知作者哪些目标因占用未改及实际完成了哪些独立目标。

系统 SHALL 在实际写入前核对整个联动写集合，包含自动更新的引用文件；一个不可拆的联动组遇到占用时不得部分提交。批量操作 SHALL 允许不依赖受阻项的其余目标继续，并保留对受阻项的明确结果。占用不替代现有文档修订及引用核对，也不新增对作者手动保存的限制。没有实际待审改动时，成功结束、失败或停止的写入 SHALL 在有关操作真正收口后释放临时占用；仍有待审改动时遵循审阅占用规则。

#### Scenario: Read a chapter while its writes are occupied

- **WHEN** Session 1 开始为章节甲生成或润色正文，但尚未落盘；Session 2 读取该章，并随后尝试改正文、改属性或删除同一个文件
- **THEN** Session 2 可以读取保存稿，写入即时返回指向章节甲和 Session 1 的占用结果，不派发重复的正文生成，不改变该章文件，也不阻断 Session 2 处理其他章

#### Scenario: A read-only run does not reserve its source documents

- **WHEN** Session 1 正在只读核对同一本小说的资料，Session 2 请求更新其中一份没有占用的文档
- **THEN** Session 2 可核对修订并写入，不因只读任务而被拒绝

#### Scenario: Reject only occupied independent items and inseparable writes

- **WHEN** 一个批量任务包含一个被占用文档及其他独立文档，另一个联动写入需要同时修改该占用文档的引用
- **THEN** 批量任务分别报告占用和独立项实际写入结果；联动写入在任何关联成员落盘前整体被拒绝

#### Scenario: Release a cancelled write without a pending review

- **WHEN** Session 1 取得文档占用后失败或被停止，且该文档没有未结清审阅改动
- **THEN** 相关操作收口后该文档立即可由另一 Session 修改，无旧内容迟到落盘

### Requirement: Continue an active writing job across bounded execution windows

绑定作品的活跃写作任务 SHALL 能在同一 Session、同一用户可见 Run 和同一工作区并发保护下跨多个有界执行窗口。每个窗口最多处理 200 轮。存在能推进当前作者目标的可核对新进展时，Harness SHALL 能在窗口结束后保存继续所需的进度并接入下一窗口，无需作者再发消息。进展包括新的必要取材、可复用的完整私有片段或实际提交；重读同一结果、重放写入或重复相同失败不得重置执行边界。当前指令、完整目标、适用限制、真实回执、现稿和必要断点 SHALL 在有界上下文中保持可用。交接不要求已登记的动作列表、阶段状态或指定下一工具。

交接 SHALL 延续当前 Run 的作者指令，服从原有工具数据约束和取消。历史、笔记、Skill 和候选 MUST NOT 独立授权写入。作者停止、作品移入回收站时 SHALL 停止在途工作和后续窗口，区分已提交稿件、可恢复私有片段和未保存预览。退出或重启后不自动派发；作品恢复后也只有作者在同一会话明确继续才按最新现稿和回执续跑。硬删除会话或永久清理作品 SHALL 清理关联状态和私有产物，迟到的结果不得重建。沿用现有运行状态和停止入口。

#### Scenario: Continue an active book after reaching the window boundary

- **WHEN** 一个长篇 Run 已独立完成若干工作，触及窗口轮数上限，仍有当前指令内的待办
- **THEN** 下一窗口使用同一 Run 和最新进展，未完成项可继续处理，已完成项不重放，不因换窗口改变任务范围或冒充交付完成

#### Scenario: A run with no progress does not gain another attempt from a window switch

- **WHEN** 可用请求已达到边界，只有相同的失败或重复读回，没有新的可复用进展
- **THEN** 运行有界结束并保留已有产物，不以更换窗口持续重试

#### Scenario: Stop, reopen or delete a job at the handoff

- **WHEN** 作者停止、退出、移入回收站、删除会话或清理作品时，仍有在途响应或待发窗口
- **THEN** 不从迟到结果派发或恢复已删除状态；重新打开未删除会话只读取历史，明确继续才核对当前稿件和有效断点

### Requirement: Committed change notifications and live chapter previews

应用 SHALL 将确认落盘的小说变更及时投影到资产列表及相关文档，并将写章的未提交增量正文明确标为生成预览。存在多个活跃 Run 时 SHALL 按当前作品、章节及可用的基线修订匹配生成预览，不使用书级第一个 Run 作为选择依据。预览只出现在目标章的无冲突视图，成功校验并落盘后才成为原稿；失败、停止或提交前提不匹配 SHALL 不以预览覆盖磁盘。未保存的人工输入 SHALL 不被后台更新覆盖，也不会无提示保存到已经变更的文件上。

符合条件的章节 SHALL 在当前 Markdown 模式显示实时生成正文。源码模式显示只读的 Markdown 源码，分屏显示同一份只读源码和对应渲染，预览模式显示其渲染内容。生成状态下 SHALL 禁止手动保存生成中的正文，切换模式 SHALL 保持生成状态与文档修订。生成预览的适用条件消失时 SHALL 按当前草稿及实际磁盘版本恢复正文显示。

#### Scenario: Committed updates refresh an open asset view

- **WHEN** 运行中的 Agent 新增、修改或删除正在查看的主体、伏笔、章节或大纲中的一项
- **THEN** 成功落盘后，对应列表或干净的文档视图更新，无需手动刷新，也不会把未提交的工具输入当成文档

#### Scenario: A selected chapter receives actual streamed prose

- **WHEN** 写章工具为当前选中且无未保存编辑的章生成两段可独立观察的文本
- **THEN** 章节视图在本轮结束前逐次显示标记为未保存的生成预览，磁盘保持旧稿；成功提交后生成预览由已保存正文替代

#### Scenario: Preserve a human draft when a committed change arrives

- **WHEN** 作者有未保存的章节编辑，后台对同一章提交了一次变更
- **THEN** 界面保留未保存文本并提示冲突，可复制草稿或重载磁盘原稿；旧编辑缓冲不会静默覆盖新文件

#### Scenario: Reject an obsolete generation base

- **WHEN** 写章任务生成预览期间，原稿已被其他已确认的写入更改
- **THEN** 写章任务不提交基于旧稿的预览，显示冲突并保留已经更改的磁盘正文

#### Scenario: A workspace file is changed outside the managed write path

- **WHEN** 用户使用外部编辑器保存了有效的 Markdown，或通用 Shell 命令在当前工作目录修改文档
- **THEN** 应用重读受影响的文档，重新聚焦时能核对磁盘源，重复通知不会产生重复列表项

#### Scenario: Switch Markdown modes during chapter generation

- **WHEN** 作者在符合生成预览条件的章节中切换源码、分屏和预览，随后生成成功提交、失败或被停止
- **THEN** 各模式使用当前生成正文并明确标记为生成中且未保存，源码不可编辑，切换期间磁盘正文保持不变。生成结束后按实际文件及人工草稿显示，只有成功提交的生成正文成为已保存内容

#### Scenario: Show the selected chapter preview from concurrent runs

- **WHEN** 同一小说的两个 Session 分别生成章节甲和乙，同时都有可观察的预览，作者在章节之间切换或重载界面
- **THEN** 无冲突的当前章只显示自身生成预览及状态，不受另一个 Run 或侧栏选中会话影响；其中一章生成结束不会清除另一章的预览

### Requirement: Stop runs and hard-delete sessions without resurrection

面板 SHALL 支持停止一轮运行并等待被管理的流、工具和写入退出。主动停止保留已提交改动，丢弃未提交生成预览。删除 Session SHALL 不要求删除确认、不归档。活跃 Session 先停止再实际移除历史。

开始将作品移入回收站后，后台 SHALL 阻止目标作品的新会话和运行，等待已受理的会话创建、在途运行及受管理写入收尾，再移动目录。同一实际目录的普通目录会话也 SHALL 停止相关在途运行，但其历史 SHALL 保留。移入 SHALL 保留目标作品已保存的关联会话和按现有停止语义保留的写作状态。回收站状态 SHALL 不被记成旧会话的 `missing: true`，且作品在回收站期间不能创建小说会话或发起运行；恢复不自动续跑。

永久清理 SHALL 按 `bookId` 移除全部关联会话的持久历史和运行时状态，再硬删除属于该条目的回收站作品目录并清理相关持久产物。碰到会话清理失败时，后台 SHALL 保留作品目录供重试。普通目录和其他作品的会话历史 SHALL 保留。

接受明确的永久清理请求后，后台 SHALL 在硬删除任何文件前持久化目标作品 ID 和清理来源。应用或后台重启后 SHALL 只继续针对该来源清理剩余会话和作品目录，不能改删个人目录。升级前已受理的硬删除 SHALL 按原来源继续。已确认不存在的文件或目录 SHALL 计为该项已完成。全部清理完成后 SHALL 移除待删记录。暂时无法清理的作品 SHALL 保留待删记录并报告失败，以便下次启动或用户重试。恢复 SHALL 沿用按作品的并发保护，单个作品受阻不得阻断其他作品的正常使用。

启动时，后台 SHALL 复用旧会话日志解析，只硬删除最后一条有效 Session 记录具有有效 `bookId`、明确为 `missing: true` 且能确认作品既不在个人书库也不在回收站的旧会话。普通目录会话、标记不符、作品仍存在或状态无法确认的会话 SHALL 保留；有待清理记录的作品交给对应清理流程。

#### Scenario: Delete a Session while writing

- **WHEN** 用户直接删除一个有在途工具或未提交预览的 Session
- **THEN** 系统阻止新任务、停止并等待写操作结束，移除持久化历史；迟到事件不会把会话或历史重新建回来

#### Scenario: Move an active novel to the trash without deleting sessions

- **WHEN** 用户将当前被 Agent 使用的小说移入回收站
- **THEN** 受管理任务和后续窗口停止，已提交改动及会话历史保留，迟到结果不提交到作品；回收期间新的小说会话和运行被拒绝
- **AND** 重启后恢复作品仍能打开同一会话，不自动发起模型请求

#### Scenario: Concurrent workspace deletion cannot restore a deleted session

- **WHEN** 回收站作品正在被永久清理，而其关联 Session 正被单独硬删除
- **THEN** 两个删除流程协调该会话的在途清理，删除已完成的会话可直接继续。已删除的会话文件和条目在重启后也不复活

#### Scenario: Serialize session creation with moving a novel to the trash

- **WHEN** 新小说会话的创建与该小说移入回收站交错
- **THEN** 等待已经受理的创建，后续创建和运行请求得到作品不可用的结果。移入完成后已保存的会话文件仍在

#### Scenario: Preserve history outside the purged novel

- **WHEN** 用户永久清理一本有多个会话的回收站小说，同时存在同名小说或使用原路径的普通目录会话
- **THEN** 只硬删除目标 `bookId` 关联的会话。其他作品和普通目录会话的历史保留

#### Scenario: Retry a novel purge after a session removal error

- **WHEN** 永久清理时一个关联会话的历史文件因权限或占用无法删除
- **THEN** 回收站的作品目录和待删记录保留，失败文件和对应会话仍可定位。消除错误后，下次启动或用户重试会继续清理，已清理的会话文件不会恢复

#### Scenario: Complete a novel purge interrupted while removing sessions

- **WHEN** 待删记录已持久化，应用或后台在删除一部分会话后退出，回收站作品目录仍存在
- **THEN** 重启后仅清理该 `bookId` 的剩余会话和回收站作品目录，完成后移除待删记录。处理期间该作品无法创建会话或启动运行，其他作品可继续使用

#### Scenario: Reconcile a deletion whose files are already gone

- **WHEN** 应用在所有关联会话及作品目录已移除、待删记录尚未清除时退出
- **THEN** 重启核对磁盘后移除该记录，再次重启时已删作品和会话仍不存在

#### Scenario: Resume a pre-upgrade hard deletion

- **WHEN** 升级前已受理的硬删除留下按原书库位置记录的待删条目
- **THEN** 重启按旧语义完成它，不将其列为回收站作品，也不以此清理回收站中同 ID 的其他目录

#### Scenario: Clean confirmed legacy missing sessions at startup

- **WHEN** 启动加载旧会话日志，其中混有明确标记缺失且作品确实不存在的记录、同一标记但作品仍在个人书库或回收站或状态无法确认的记录、无标记的缺失目录会话及普通目录会话
- **THEN** 只硬删除具有明确缺失标记且确认作品在两处都不存在的小说会话。作品目录仍在但只有 `book.md` 缺失、权限错误或挂载暂不可用时保留相应历史

### Requirement: Bounded session context and append-only checkpoints

Harness SHALL 为实际模型请求估算输入预算，对旧文本和完整的历史工具往返按需压缩。压缩 SHALL 保留当前指令、关键作者约束、继续任务需要的进度、近期工具的匹配调用及协议所需原生状态。旧消息和整书任务的索引不因压缩改变。检查点 SHALL 私有且追加写入 Session；摘要失败 SHALL 有有限回退，不无限重试。每次开始新的 Run 时，Harness SHALL 仅为同一会话的近期旧对话原文计算配额：从首条主 Agent 请求的规划输入预算扣除系统指令、当前消息和工具定义的输入估算，取非负剩余空间的 `43%`（向下取整）作为一项约束。若配置能力来源为供应商声明，另一项约束为规划输入预算的 `5%`（向下取整）；若使用厂商兜底、通用兜底或无已确认额度，另一项约束为 `9,800`。SHALL 取两者较小值，从最近开始保留完整的旧对话分组。此配额不增加总输入预算，不改变作品记忆、摘要请求预算或当前 Run 工具往返的裁剪规则。

#### Scenario: Compact a long session with intact tool exchanges

- **WHEN** 长对话和多次工具调用超过保留预算
- **THEN** 实际的后续请求缩小，仍有当前方向、最早的已保留方向和足以继续的状态；近期 call/result 成对，所需原生字段原样透传

#### Scenario: Reopen a session after a checkpoint

- **WHEN** 产生压缩检查点之后重启应用或摘要端点失败
- **THEN** 原始会话可完整读取；重启后可用检查点和未压缩尾部继续，既不自动执行任务也不回放旧工具

#### Scenario: Scale retained dialogue with the confirmed input budget

- **WHEN** 同一会话开始新的普通请求，配置中的 DeepSeek 能力来自供应商声明，规划输入预算为 `1,039,184` 且剩余空间约束允许
- **THEN** 近期旧对话原文的预算为 `51,959` 个估算 token；实际发出的原文仅来自同会话可用的完整分组，不为填满配额回读既有检查点前的原文或其他会话

#### Scenario: Keep current input and unknown capability fallbacks bounded

- **WHEN** 当前系统指令、作者消息和工具定义使剩余空间约束低于原文上限，或能力来自厂商兜底、通用兜底或未确认的配置
- **THEN** 前者由剩余空间的 `43%`（向下取整且不为负）限制；后者按剩余空间约束与 `9,800` 中较小者规划，即便厂商兜底声明了 1M 窗口也不改用 `5%`；未纳入的旧对话按既有检查点机制处理，不删除原始记录

### Requirement: Bounded durable tool execution receipts

实际执行的主工具及其既有写作子请求工具 SHALL 写入有限的回执，包含调用身份、结果和可确认的提交证据。回执 MUST NOT 把未执行调用变成成功操作，也不得存模型原生思考、供应商密钥、附件内容和原始工具输出。主 Agent 的委派与等待调用只记调用结果，不是子任务完成或业务提交的证据；委派任务内部的查询和报告往返 MUST NOT 写入父会话历史或持久回执，不随重启重建。

主工具回执 SHALL 只统计本次实际调用所属的工作区提交，保留原调用配对和逻辑轮。`commitCount` 计入全部实际提交，`commits` 按提交顺序保留前 24 项；最近 32 份回执的会话窗口不限制逐章润色凭据。回执明细被截断、返回给模型的内容被省略或工具在替换后抛错，MUST NOT 使被替换或删除的旧修订继续作为本次运行中有效的原文或检索覆盖。工具正常返回、稿件实际提交、交付目标满足和回执持久化是不同结果。

主工具执行后若回执追加失败，Harness SHALL 沿用原有不确定错误与停止处理，保留已经提交的文件及仍需核对的进度。MUST NOT 重试原操作、继续执行同轮余下工具、将未确认的追加当作成功或根据诊断补写回执。

#### Scenario: Inspect successes and failures after restarting

- **WHEN** 工具写入成功、部分成功或执行失败后打开同一 Session
- **THEN** 历史文件中的确认状态、实际落盘的文档身份及版本能区分已写和未写操作，且没有自动重放

#### Scenario: A successful start receipt does not prove completion or persistence

- **WHEN** 主 Agent 启动一个稍后失败的子任务并等待，之后重开 Session
- **THEN** 只保留主调用的有限回执且没有业务提交；子任务说明、报告和往返未存入父会话，打开历史不重建或执行任务

#### Scenario: Invalidate a revision beyond the retained receipt detail

- **WHEN** 一次实际调用提交 25 个不同目标，第 25 项在本 Run 已有原文和检索覆盖，调用完成后工具结果又因超限被省略
- **THEN** 该调用只有一份回执，提交数为 25，明细为前 24 项；第 25 项旧修订对应的原文与覆盖也已失效，未受影响的来源不因此丢失

#### Scenario: Keep a partial receipt after an exception

- **WHEN** 主工具保存第一项及其关联变更后抛错，另一未提交项仅出现在计划里
- **THEN** 回执按原合同标明部分成功，只计入实际提交的第一项与关联变更，不把计划、失败项或后续读回的外部修订计入

#### Scenario: Receipt persistence fails after a real replacement

- **WHEN** 两个顺序工具都在本轮合法回复中，第一项的文件已替换，随后注入该主工具回执的追加失败，未请求停止
- **THEN** 保留第一次替换，报告可定位的回执不确定错误并结束本轮运行；第二项未执行，没有自动重做或伪造成功回执。重开本身不派发，后续明确的新修改仍可按现稿处理

### Requirement: Tool-scoped writing requests in a single Harness loop

同一个主 Agent SHALL 理解当前作者目标、选择 Skill 和所需资料、决定写作安排及下一工具。后台 MUST NOT 按自然语言匹配任务模式，也不引入写作子 Agent、固定整书阶段、逐项登记、语义核验请求、审批或等价的强制前置流程。只读委派仍是只读。作者仅讨论、比较或要求方案时不得修改作品；直接指令或明确承接可见方案可以直接选用现有工具。

小说工具 SHALL 使用绑定作品的受管读写，并按实际操作校验协议、参数、确定的文档前提和提交结果。资料和大纲接收主 Agent 已写好的 Markdown，不为此发起隐式模型生成或裁决。长正文工具 SHALL 能围绕指定章及单元使用独立流式请求；该请求使用当前指令、当前单元和相关书内资料，不继承整个外层对话、System 或通用工具集。受管工具的可定位失败和有界结果 SHALL 回到同一 Agent；助手可定向补读、改变做法、处理其它工作或说明问题，不自动扩大目标或改用其他写入路线。选择与执行都服从当前作者指令、作品绑定和取消。

#### Scenario: Execute a complete managed write in the same loop

- **WHEN** 主 Agent 为直接要求的资料目标发出合法的写入调用
- **THEN** 工具直接执行，返回提交或具体错误；没有范围门禁、隐式生成请求或审校请求，结果可由同一 Agent 用于下一步

#### Scenario: A whole-book request and a single chapter are interpreted differently

- **WHEN** 作者要求创作十章完整故事，或另一个用例只要求写第十章
- **THEN** 同一 Agent 分别保留完整十章目标和局部目标；两者都不依赖登记和激活，局部请求不会接管旧整书

#### Scenario: Continue independent work after an operation fails

- **WHEN** 一处补丁发生版本冲突而同一 Run 仍有与之无关的资料要保存
- **THEN** 工具返回目标和冲突原因，不覆盖作者新稿；Agent 仍可保存独立项，不被专用恢复流程限制

### Requirement: A confirmed book edit proposal carries scoped intent across turns

作者只要求讨论或查看修改建议时，主 Agent SHALL 可以读稿并提供可见方案，不生成或修改作品文件。作者在同一作品、同一会话明确采用一份可定位的方案时，主 Agent SHALL 遵循该方案与本轮新增限制，不要求重述 ID、动作词、原句或再次审批。作者直接要求修改时可直接选择受管工具。未采用的模型提案、参数、其他会话或参考材料不得独立成为修改依据。需要相关资料与本次新写正文保持一致时，主 Agent 可按现稿和实际回执完成本轮要求内的调整，各写入分别核对。

#### Scenario: Review a proposal and then execute it in the same session

- **WHEN** 作者先要求查看方案，再对同一会话刚展示的明确方案说「就按这个改」
- **THEN** 首轮只读，第二轮以同一主 Agent 直接执行，不经过额外登记、语义裁决或作者确认；正式产物分别以回执核对

#### Scenario: A later restriction or ambiguity does not enlarge the proposal

- **WHEN** 作者缩小范围或禁止改稿，或者其指代在多个方案间有实质歧义
- **THEN** 遵从新限制；对未能定位的事项读回核实或说明歧义，不修改无关稿件、不因笼统同意整章覆盖

### Requirement: Use a shared default total timeout for ordinary model requests

未选择其它时限策略的模型请求 SHALL 使用 1,200 秒的单一绝对总时限，适用于所有支持的协议、供应商和工作区。客户端传输自身的默认响应头等待和响应体等待 MUST NOT 提前截断这类请求。收到响应头、SSE 数据或进行连接补发不重置总时限；作者取消仍立即生效。明确配置的调用时限、分阶段截止和任务级边界 SHALL 沿用各自策略。

#### Scenario: A slow ordinary request starts with the extended deadline

- **WHEN** 普通模型请求在 Chat、Responses 或 Messages 上实际派发，且调用方未指定不同策略
- **THEN** 派发诊断记录 `totalTimeoutMs: 1200000`；客户端默认的较短 HTTP 等待不提前终止该请求

#### Scenario: Preserve cancellation, failures and independent deadlines

- **WHEN** 作者在请求尚未结束时停止、请求到达本地总时限、网关提前返回错误，或调用方使用连接探测、行内补全或分阶段流策略
- **THEN** 停止、本地时限及外部错误分别沿用各自分类；独立短时限和恢复规则不因共享默认值改变

### Requirement: Recover transient model connection failures before response headers

主 Agent 和写章正文请求遇到已分类的响应头前暂态连接故障时，Harness SHALL 在同一 Run 使用原模型和原出站请求补发，覆盖 Chat Completions、Messages、Responses 及其适用的供应商或兼容端点。暂态连接故障包括由稳定底层代码确认的暂态 DNS、底层建连超时及套接字中断，区别于证书、永久 DNS、未知连接原因和应用内部异常。Writer 自己的请求时限、作者取消、重定向、HTTP 状态响应、响应头后的流故障、输入超限、输出触限和坏工具参数 SHALL 由各自的路径处理。重定向 MUST 被拒绝。

同一主 Agent 逻辑轮或同一待写单元 SHALL 合计最多进行五次额外实际派发，计入首发至多六次。持续在响应头前发生符合条件的故障且时限和前提均有效时，SHALL 允许五次连接补发。已有的同轮或同单元恢复及合格的 GenAI 无输出断流补发占用该总额，并继续受各自的资格及次数约束。连接补发耗尽 SHALL 结束受阻步骤。只有按现有工作流确定的新独立动作或新待写单元可以开始新的计数。边界按实际出站计算，尚在退避或派发前被取消、到期或阻塞的请求不扣派发次数。

补发 SHALL 使用可取消的有界退避，并遵守该出站请求首次派发的绝对截止时间和各次适用的阶段时限。补发复用首次实际派发的模型、有效上下文、工具定义、预算及原生工具结果配对，含首次派发携带的完整整书指引。已有工具交接的业务状态只更新一次；只有完整有效的回复才能产生新的工具执行。失败后 SHALL 报告终止原因并保留已核对进度。

#### Scenario: Apply five connection retries uniformly

- **WHEN** 主 Agent 使用任一支持协议遇到五次连续的已分类响应头前暂态故障，时限和前提允许第六次实际派发，随后返回完整有效响应
- **THEN** 同一 Run 和逻辑轮共派发六次，使用相同的模型和请求内容，只有成功响应的有效工具调用执行一次。若第六次也同类失败，则报告额度耗尽，保留既有提交

#### Scenario: Preserve the shared allowance across different failures

- **WHEN** 同一逻辑轮内连接补发、坏 JSON 重取、输出触限、符合条件的本地总时限续接或 GenAI 无输出断流补发先后需要派发，或应用层恢复请求本身遇到响应头前故障
- **THEN** 每次实际派发使用同一总额，后四类共享一次同轮应用层恢复。同一逻辑轮实际派发最多六次，成功工具只执行一次，已达次数边界时报告实际终态

#### Scenario: Stop at the applicable retry boundary

- **WHEN** 退避中取消、原绝对截止时间到达、响应头已到达后流中断，或请求遭遇证书错误、重定向拒绝、永久 DNS、未知连接原因或内部回调故障
- **THEN** 连接补发的新增派发数为零。终态保留实际阶段与原因，重定向目标的访问次数为零，已有结果保持可续接

### Requirement: Recover an empty incomplete GenAI main-agent stream once

绑定小说的主 Agent 使用 GenAI 时，若已建立有效 SSE 响应，可观察到 EOF 或 `[DONE]`，且适配器确认没有模型输出与有效协议终态，Harness SHALL 在作者未取消、原截止时间有效且仍有恢复与派发额度时，在同一 Run、同一逻辑轮原样补发一次。资格适用于首轮及工具结果交接后的请求。正文、思考文本、工具候选及原生输出片段（包括仅有签名的片段）均计为已有输出。无法可靠判断输出或终态的结构、读取异常、格式错误、明确触限、明确拒绝、HTTP 错误、本地超时与取消 MUST NOT 触发本规则。`STOP` 仍是 GenAI 的成功终态，`MAX_TOKENS` 继续按明确触限处理。

补发 SHALL 复用首次实际派发的模型、协议、作者思考选项、系统指令、上下文投影、工具定义、预算及原生工具配对，包括 `thoughtSignature` 和对应的 `functionResponse`。补发 SHALL 使用可取消的有界退避，并遵守首发绝对截止时间。应用层恢复机会与坏 JSON 重取、明确触限和符合条件的本地总时限恢复共享一次。响应头前连接补发和应用层恢复合计占用同一逻辑轮的六次实际派发总额。取消、到期或额度不足而未交给传输的请求 MUST NOT 计作新派发。

已有工具执行、回执及一次性业务交接 SHALL 保持一次。只有完整合法的回复才能产生新的工具执行并进入后续模型历史及持久会话。补发再次失败、取消或无法派发时 SHALL 有界结束并保留实际终止原因、同一 Run 的诊断编号和已完成工作。

#### Scenario: Replay a novel turn before any model output

- **WHEN** 小说主 Agent 在首轮，或在两个合法工具结果交给下一轮后收到有效 SSE，流在缺少模型输出和协议终态时以 EOF 或 `[DONE]` 结束，且额度与时间允许补发
- **THEN** 新派发属于同一 Run 和逻辑轮，出站请求体一致，既有工具和一次性业务交接只执行一次，只有补发的完整回复进入历史并可产生新工具执行

#### Scenario: Keep partial output and explicit failures on their existing paths

- **WHEN** 流在发出正文、思考、工具候选、仅签名片段或无法判定的内容后结束，或者适配器观察到正常 `STOP`、明确触限、读取异常、格式错误、拒绝、HTTP 错误或本地超时
- **THEN** 无输出断流规则没有新增派发，已有分类及对应规则继续生效，失败流的输出与调用不进入历史或执行

#### Scenario: Respect the original deadline and shared dispatch allowance

- **WHEN** 在退避期间取消或到达首发绝对截止时间，或先前连接补发已用尽六次实际派发，或唯一的应用层恢复请求再次遇到断流、触限或超时
- **THEN** 系统没有额外应用层派发，保留实际终止原因、原 Run 诊断编号和既有回执，逻辑轮派发总数不超过六次

#### Scenario: Scope empty GenAI replay to the novel main agent

- **WHEN** 同类流失败发生在普通目录会话、委派任务、写章子请求、探针、行内补全或其他协议
- **THEN** 各入口沿用自身恢复规则，小说主 Agent 的无输出断流规则没有新增派发

### Requirement: Recover a malformed Messages tool batch before execution once

外层主 Agent 的 Messages 响应正常结束但有工具参数不能解析为 JSON、且本轮未执行工具时，Harness SHALL 拒绝整批。若本逻辑轮有剩余派发额度且未使用应用层恢复，SHALL 从最后合法上下文在同一 Run、同一逻辑轮重取一次。该机会与主请求明确触限和符合资格的本地超时恢复共享，并计入同轮派发总额；符合条件的连接补发只能使用现有剩余额度。不得猜补参数、部分执行坏批次、回传损坏原生块或重做先前工具动作。失败尝试的临时文本不得进入后续请求或持久对话。重取成功按通常工具合同处理；再次失败或取消 SHALL 有界结束并保留实际原因和进度。断流、明确触限、鉴权失败和合法 JSON 的 Schema 错误各自沿用正常处理，不触发本重取。

#### Scenario: A completed Messages response contains invalid tool JSON

- **WHEN** 同一完整响应含可解析和不可解析的工具参数，重取返回有效调用
- **THEN** 原批次执行和提交为零；新请求属同一 Run 和逻辑轮，仅有效调用执行一次，既有成果不重放

#### Scenario: The single retry also fails or the author stops the run

- **WHEN** 已重取一次仍无有效响应，或作者在重取前或中途停止
- **THEN** 不继续重取，不执行坏批次，保留原有成果并区分失败与取消

#### Scenario: Other model or tool failures do not trigger malformed JSON recovery

- **WHEN** 请求断流、明确输出触限、鉴权失败，或合法 JSON 不符合工具 Schema
- **THEN** 使用各自的正常分类与处理，不按坏 JSON 补派；明确触限按有界恢复规则评估

### Requirement: Harness composer supports Enter to send and Shift Enter for newline

当焦点在 Harness 消息输入框且可以尝试提交非空消息时，未修饰的 Enter SHALL 通过现有表单提交一次；Shift+Enter SHALL 在光标／选区位置换行且不发送。按钮与键盘 SHALL 使用相同的校验和提交逻辑，并保留模型、思考档位、附件、会话和所选章。无可用模型时 SHALL 走相同的输入区告警逻辑，不发请求。提交失败保留输入及附件；键盘不得绕过工作区不可用、空白、运行中和提交中的限制，不得触发停止或改变其他编辑器的 Enter 行为。

#### Scenario: Use the keyboard to compose and submit a multiline message

- **WHEN** 作者在 Harness 输入框输入文字、按 Shift+Enter 再输入下一行，然后按 Enter
- **THEN** 只发一个会话启动请求，正文带有换行且提交参数同点击发送；点击发送仍可用

#### Scenario: Enter confirms an IME candidate without sending

- **WHEN** Windows 中文输入法正在组合或使用 Enter 确认候选字，随后在非组合状态按 Enter
- **THEN** 第一次只处理选字、不发送，之后一次正常发送；其他修饰键组合和 Markdown 编辑器键位不被截获

#### Scenario: Repeated or unavailable submissions do not start another run

- **WHEN** 作者长按 Enter、在提交尚未完成时再按 Enter／点击按钮，或当前仅空白、无模型、工作区不可用或任务正在运行
- **THEN** 不会双发或绕过不可用状态，不会意外清空草稿、清除附件或停止现有任务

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

### Requirement: Plan each model request within saved capability and context limits

Harness SHALL 用同一规划规则约束各请求：实发输出由当前用途、保存的模型能力、适用协议上限及剩余上下文共同约束；输入按上下文扣除本次输出和安全预留并遵循已知独立输入上限。用于装配的预算 SHALL 与最终派发一致。必要输入装不下时 SHALL 给可定位的上下文不足结果，不静默截断或发出无效请求。普通主请求、只读任务、写章和其他用途保留按实际负载选择的有界预算。适用于高输出生成的 `long-writing` 仍受现有策略上限约束，不因整书标签、指南送达或旧任务记录自动选择高输出或延长截止。

同一流式写章能力为 `draft`、`append`、`replace` 和 `insert` 按实际单元输出、支持的推理设置、上下文与协议规划额度及已适用的流时限。整书中的单章不会因其所属目标被派发为准备性长请求。Skill 需要使用时，其实际派发内容符合正常上下文预算；不得把被裁掉的指引或原文记为已送达。现有取消和实际派发上限保持有效。

#### Scenario: Successful skill delivery is not a budget or write switch

- **WHEN** 主 Agent 加载 `generate-novel` 并请求保存一张短卡，随后调用流式写章
- **THEN** 普通往返使用与实际负载匹配的额度，写章按实际生成单元规划；不因指南令普通请求继承大输出或长时限，也不影响写入前提

#### Scenario: Plan a chapter request within its actual provider limits

- **WHEN** 目标正文单元和输入使用小上下文或有限输出的配置
- **THEN** 所用输入装配和实际派发受同一预算约束，可按既有写章能力缩小单元；仍装不下的必要输入明确报错，不发超额请求

#### Scenario: Calculate input using the applicable output target

- **WHEN** 配置声明 `1,048,576` 上下文、`393,216` 最大输出且没有更小适用上限，分别规划普通请求和已有资格提档的写作请求
- **THEN** 普通请求按 `8,192` 输出、`1,039,184` 输入规划，大预算请求按 `65,536` 输出、`981,840` 输入规划（均扣除 `1,200` 预留）；出站字段采用同一规划值，而不是每轮使用 `393,216`

#### Scenario: Clamp requests and keep mandatory input intact

- **WHEN** 受控端点配置的适用最大输出比请求用途目标更小，或必要上下文与安全余量无法在适用窗口内装入
- **THEN** 前者在装配上下文前以较小的输出预算计算输入空间，出站使用实际限额；后者标记 `context_limit`，不发出请求或截掉必需资料，也不改变已落盘内容

### Requirement: Normalize explicit provider output limits

Harness SHALL 识别已正常收到的供应商触限终态，将 Chat Completions 的 `finish_reason: length`、Messages 结束事件对应的 `stop_reason: max_tokens` 和 Responses 的 `response.incomplete` 且 `incomplete_details.reason: max_output_tokens` 归为明确的供应商 `output_limit`。该分类 SHALL 供主 Agent 和直接写作请求在各自的恢复范围内使用。缺少终态、非长度原因的未完成响应、鉴权失败、输入超限、超时、取消和 Writer 本地篇幅保护 SHALL 保持各自的原因和处理语义。

#### Scenario: Distinguish output limits from other incomplete responses

- **WHEN** 三种协议各有一次明确的长度终态，并有断流、非长度的 Responses 未完成或已取消作为对照
- **THEN** 只有明确报告触限的请求取得供应商 `output_limit` 分类，可由对应写作流程评估恢复资格

### Requirement: Recover an explicit main-agent output limit through bounded steps

绑定作品的主请求收到明确供应商 `output_limit`，或已进入成功流后触及适用的明确本地总时限时，若该逻辑轮尚未执行工具、Run 未取消、存在可装入的有效上下文且仍有派发额度，Harness SHALL 支持在同一逻辑轮从最后有效状态实际续接一次。两类恢复和 Messages 坏参数重取共享一次应用层续接机会；连接补发使用同轮既有剩余额度。窗口更换不重新赋予机会。已核对无待办时不得多派发。

不完整终止的整批工具 SHALL 不执行，即使暂态调用看似完整。失败输出及原生参数不得放入后续模型历史、正式正文或持久对话。续接使用新请求身份，保留本轮作者指令、必要资料、原生协议配对与已发生的提交，视预算压缩旧的已结算往返。新响应完整结束后 SHALL 适用通常的工具声明、参数和实际执行条件，不因恢复额外限制为某个阶段、指定动作、单调用或输出额度的固定参数比例。Agent 选择处理较小单元或其他可推进工作，不改变原交付目标。再次失败、无额度、上下文不可用或取消时 SHALL 有界结束，保留稿件和真实分类，不执行或重放失败请求的工具。

对包含大量可重新获取的网页结果的请求，续接 SHALL 优先减少历史网页原文、保留可核对的来源指针与最近相关摘录，给出按小步继续的提示。内置配置的续接及后续主请求 SHALL 沿用当前 Run 固定的作者思考选项，并保持该协议有效的原生工具和思考状态。现有输出额度、重试及续接机会上限继续适用。

#### Scenario: A full write follows a length stop after several web reads

- **WHEN** 主 Agent 已读多个网页，下一轮明确触限，随后续接返回完整的普通写入调用
- **THEN** 续接保留作者指令、可引用来源及完整的工具配对，减少旧页面正文，并在内置配置上沿用作者选项。截断的旧调用不执行，合法新调用照常执行

#### Scenario: A complete normal tool call follows a length stop

- **WHEN** 主 Agent 收到明确长度停止，随后在本轮正常续接中返回符合常规合同的写入调用，其参数超过旧控制预算的八分之一
- **THEN** 原截断批次零执行；新调用适用普通参数和写入条件，不因额外恢复规则拒绝，并可通过真实提交验证

#### Scenario: Distinguish local timeout from recovery failure and cancellation

- **WHEN** 正常流到达本地总时限，后续一次实际续接又失败；或停止发生在续接前或中
- **THEN** 终态和诊断分别保留原超时与续接的真实结果，不转换成登记失败，不额外补派，不丢弃先前提交

#### Scenario: An executed tool failure remains a normal tool result

- **WHEN** 完整合法的主请求所调用的工具已有执行结果，而工具因冲突或子请求超时未写入
- **THEN** 结果归到实际调用并交还同一 Agent，不把它当作主请求未执行工具而重新播放批次

#### Scenario: Recover later work after observed progress

- **WHEN** 触限后的拆分动作产生可核对进展，后续的独立工作在同一 Run 再次触限，而且存在更小动作
- **THEN** 系统再次从新的进展点拆小，先前小动作的结果和已提交稿件不被重做

#### Scenario: Repeated output limits or mixed failures do not chain attempts

- **WHEN** 同一逻辑轮先后遇到坏 JSON 和输出触限，或续接再次触限
- **THEN** 已派发的应用层恢复最多一次，报告实际终态并保留原有成功提交

### Requirement: The main agent discovers session-available tools without natural-language pre-routing

Harness SHALL 把当前用户消息、有关的同会话上下文及当前会话边界交给同一个主 Agent。后台 MUST NOT 从自然语言提示匹配专用流程、授权、工具顺序或任务专属进度。首次主模型请求 SHALL 先于任务专属进度和业务写入。显式能力选择与命令语法、候选检索和结构化参数校验可以确定性处理，普通自然语言的意图仍由同一个主 Agent 判断。

绑定作品与普通目录 SHALL 共享 `tool_search`。每次检索 SHALL 以发起该查询的会话或子任务实际可用的工具目录为准，返回有界的候选，以及各候选的稳定 ID、用途、读写性质和参数说明。对于由单个或多个完整工具 ID 组成的查询，规范化大小写、全角半角及分隔空白后，结果 SHALL 只包含该目录中能精确匹配的 ID。查询同时包含完整 ID 和自然语言时，结果 SHALL 优先列出精确匹配，再根据自然语言部分补充候选。某个 ID 未注册或在当前目录不可用时，MUST NOT 用共享词片段或其他工具替代它。

自然语言查询 SHALL 根据工具自身支持的动作、对象和常用别名排序。同一描述中仅为解释适用边界而提及的其他动作或工具，MUST NOT 成为该工具的正向检索用途。没有相关匹配时返回空候选。小说会话 SHALL 复用内置 Skill 的检索与按需加载。需要新能力时由 Agent 检索和选择。纯对话无需强制搜索，本 Run 已可用的工具无需重复发现。搜索无结果或工具失败时，选择权仍属于同一个 Agent，无关键词兜底流程。

新发现工具的真实 schema SHALL 从下一次模型请求开始声明，并可在本 Run 内复用。同一模型响应中附带的调用 SHALL 以该响应对应请求实际声明的工具为准。搜索结果、Skill、作品及附件 MUST NOT 自行授予权限，发现和执行均须符合当前目录的可用性与既有执行条件。

#### Scenario: Equivalent natural language uses the same agent path

- **WHEN** 作者用原句或同义表述要求添加有明确关联数量的反派、中期迹象和后期登场
- **THEN** 首个主模型请求前没有增补任务专属进度或业务写入。实际轨迹可见 Agent 发起能力发现并选择工具，保留相同作者约束，不因措辞固定查询词、章节区间或后续工具顺序

#### Scenario: Discovery respects session type and does not dispatch on no match

- **WHEN** 普通目录会话搜索文件或小说能力，或小说会话的查询无匹配
- **THEN** 普通目录可发现并执行原有允许的文件类能力，不获得小说工具或小说 Skill。无匹配时返回空候选，Agent 可重查或报告，无工具因这次查询被执行，无后台业务分支被启动

#### Scenario: Exact tool IDs are resolved only in the active catalog

- **WHEN** Agent 搜索单个完整工具 ID，或以空白分隔的多个完整工具 ID，其中包含规范化后能匹配的 ID、未知 ID 或当前目录不可用的 ID
- **THEN** 结果只包含当前目录中精确匹配的工具，全部不可用时为空。普通目录不会匹配绑定作品的工具，只读子任务不会匹配父 Agent 的写入或委派工具

#### Scenario: Rank tools by the requested action and object

- **WHEN** 绑定作品中的 Agent 分别检索人物卡说明的定点替换、向现有章节插入一段过渡、章节原文的只读查找
- **THEN** 各查询的适用工具分别优先于生成整份资料、改动章节旧文或写入相关的候选。检索提供可选能力，具体调用和参数仍由 Agent 选择

#### Scenario: Newly discovered schemas are available from the next model request

- **WHEN** 模型在同一响应中调用 `tool_search` 并尝试调用此前未声明、由此次搜索命中的工具
- **THEN** 新发现的工具在本响应中不执行。下一次模型请求实际声明该工具的原有完整定义，后续请求在本 Run 可重复使用它。调用仍须符合现有参数检查和执行前提

### Requirement: The main Agent can research the public web on demand

Harness SHALL make `web_search` and `web_fetch` discoverable as read-only tools for the main Agent. The Agent SHALL choose when to use them through the existing natural-language Session flow. `web_search` SHALL use DuckDuckGo by default without user-provided credentials and return bounded source titles, public URLs and available snippets. `web_fetch` SHALL accept a public HTTP(S) URL and return a bounded extract, its source URL and a copyable Markdown `citation` pointing to the URL actually read after any redirect. When the extract is shortened or only its reference is kept in context, the citation SHALL remain with that reference. A search result, failed fetch, or link-only reference is not evidence of delivered page text. The tools SHALL follow Run cancellation and bound their response times. Searches with no matches and failed network requests SHALL have distinguishable outcomes.

#### Scenario: Answer a current question with sources

- **WHEN** an author requests current information in the Session composer
- **THEN** the main Agent can discover and call the web tools, receive source data as a tool result, and use it in the final assistant reply in the same Session

#### Scenario: Read a link provided by the author

- **WHEN** the author gives an accessible public page URL and asks about its contents
- **THEN** the main Agent can read the page directly without a search

#### Scenario: Retain a copyable reference to the actual page

- **WHEN** a readable page is fetched after a redirect and its text is projected to an excerpt or a reference
- **THEN** its Markdown citation remains available with the final source URL; a reference without page text does not count as delivery of that text

#### Scenario: Web research fails

- **WHEN** the search service refuses a request, the page cannot be read, or a network request times out
- **THEN** the tool returns an observable failure to the Agent for this Run; a failed fetch or a search hit does not produce a fetched-page citation

### Requirement: The main agent requests book memory on demand

小说 Harness MUST NOT 在首次主模型请求前从用户措辞猜章，或预先查询并注入作品记忆。主 Agent SHALL 按需发现并调用 `book_memory_recall`，按任务需要传入查询和已定位的 `chapterId`；工具 SHALL 返回在当前作品范围内的有界结果，区分已保存前情、计划、长期约定和 Dreams 笔记。指定目标章时不返回其后的正文；未指定目标章时不得把全书正文默认为前情。写章工具已经获知明确章节 ID 后，在该动作内按章取材不受此限制。Dreams 笔记不自动加入写章取材。

#### Scenario: The agent finds prior evidence by calling the memory tool

- **WHEN** 作者在小说中请求核对早期线索或写一个早于现稿揭晓的章节
- **THEN** 首次主模型请求不携带后台预取的作品正文记忆；需要记忆时，由同一 Agent 发现并调用召回工具，得到带来源的前情，且没有越过显式目标章的剧情事实

#### Scenario: No chapter selection is not permission to preload the entire book

- **WHEN** 作者只询问作品约定，主 Agent 调用记忆工具但未传 `chapterId`
- **THEN** 工具可返回作品约定，但不把任意章节正文当作前情；主 Agent 可在需要时另行定位目标章

#### Scenario: Recall a Dreams note in a new session

- **WHEN** 该书已有对应的梦记，主 Agent 在同书的新 Session 按需查询作者的写作偏好
- **THEN** 召回工具单独列出 Dreams 笔记，不把笔记当作显式约定或此前正文，也不要求作者重新交代

### Requirement: The main agent manages durable conventions without phrase gates

由主 Agent 理解作者是否希望长期保存、更正或移除约定，并按需调用对应的记忆工具。`book_memory_remember` / `book_memory_forget` MUST NOT 用正则或关键词重新判定作者意图，也 MUST NOT 要求约定文字逐字出现在本轮作者消息中；呼叫中可传入忠实整理后的约定。工具只做作品绑定、有效参数、长度和数量限制、记录 ID 与存储结果等功能校验；不得引入额外审批、范围登记或模型许可复核。普通聊天不自动成为作者显式保存的长期约定；Dreams 可将其中可复用的内容保存为独立笔记。

#### Scenario: Paraphrased author intent can save, update and forget a convention

- **WHEN** 作者用不含固定动作词的表达要求保留一条长期写作习惯，主 Agent 传入经整理、并非作者句子的逐字摘录，随后按作者意思更新或移除该记录
- **THEN** 在绑定作品按传入参数实际保存、更新或删除，重开该书会话可看到正确结果；不要求复述原句、调用范围登记或再批准，普通讨论未触发记忆写工具时不形成显式约定

### Requirement: Dreams checks for book session updates while Writer runs

Writer SHALL 在启动就绪后异步整理一次，并在上一轮结束 30 分钟后再次检查，只在应用运行时继续。检查 SHALL 遍历当前个人书库，不要求作者打开各书或 Session。一部作品没有在当前启用配置下仍可用的已选模型行或没有新增可整理的对话时，Dreams SHALL 不为该书请求模型；没有新增对话时也不写记忆文件。首次整理 SHALL 纳入已有未整理的会话，未进入本批的对话留到后续检查。后台整理不得阻塞书库打开或现有会话。

#### Scenario: Start with existing book sessions

- **WHEN** Writer 启动且一本书已有未整理的会话及可用的已选模型配置
- **THEN** 不用进入该书即可在后台整理；没有选定可用模型行的书不发起请求，书库和编辑照常可用

#### Scenario: Consolidate new dialogue without restarting

- **WHEN** 启动轮结束后，作者保持 Writer 打开，并继续同一本书的 Session
- **THEN** 后续定时轮整理新增对话，不用重启；之后没有新增对话的检查不请求模型、不写记忆文件

#### Scenario: Skip inactive or removed book model references

- **WHEN** 一本书先前记录的候选模型均已删除或不属于当前启用接入，即使当前接入存在模型且稿件会话待整理
- **THEN** Dreams 不为该书派发请求，不以界面显示的默认首项、跨接入同名模型或其他小说的选择代替

### Requirement: A current author instruction can carry a bounded task through same-session references

当本轮作者明确要求执行或继续，同一主 Agent SHALL 能根据同一作品同一会话的可见方案、待办和已有成果理解它指向的工作。相关历史与笔记是上下文，不是执行指令；本轮作者的否定、只读要求和范围限制优先。缺少机器登记、引用文本参数或历史计数不能单独阻止同一会话的明确请求。指向不明且会实质改变作品时，Agent SHALL 定向核实或说明所需澄清，不默认扩大范围。

新 Run SHALL 对照当前 Markdown、成功回执和有用的断点，跳过仍有效项，重新读取发生变化的目标。不得重放历史写入或凭历史记录修改作者新稿。已保存整书记录不劫持只读、局部或另一个新任务；明确继续原任务时不要求作者重述原目标或使用固定词。

当前 Run 的首个主 Agent 请求 SHALL 在现有会话历史配额内优先保留紧邻的作者方向、上一轮最后一条可放入的可见回复和近期真实提交回执。较早的长消息、已有压缩检查点或会话摘要失败后的摘录回退不能单独挤掉能放入的近期承接信息。保留内容区分原消息角色、明确摘录和实际回执，当前作者要求优先。此承接 MUST NOT 要求新增模型摘要、语义核验、登记或审批请求。

#### Scenario: Continue a precise pending edit without restating earlier details

- **WHEN** 上轮说明了仍待修改的主体和正文，作者在同一会话明确要求继续处理
- **THEN** 主 Agent 根据本轮限制、可见待办和现稿执行合法操作，已满足的项不重做；无额外登记或核验模型请求

#### Scenario: History and proposals do not create independent authority

- **WHEN** 有旧整书记录、未采用的方案或引用它们的参考文件，但作者只想讨论或另行修改某一章
- **THEN** 不开始或继续旧任务，按新指令处理，不把旧授权当作当前工具条件

#### Scenario: Carry the last short reply past an oversized previous exchange

- **WHEN** 同一会话上一组含超长助手消息、数段工具活动、一条可放入的最终短答复和真实提交回执，新 Run 的历史摘要超时回退，或旧检查点已经越过该组
- **THEN** 实际首个主 Agent 请求在原有配额内仍携带紧邻的作者方向、短答复和关联的近期提交事实，回复里形似回执的文字继续作为助手文本处理，未新增摘要或核验请求

### Requirement: Task completion is independent of the run lifecycle

对可确定的任务目标，Harness SHALL 依据当前稿件和可核对的实际提交区分完成、已满足无需写入、部分完成和未完成。计划、工具尝试、预览、私有片段或 Run 正常结束 MUST NOT 单独成为交付证据。复合任务中的独立问题分别核对，即使它们使用同一工具、同一章或属于同一批；目录及大纲的保存不算该章正文。已知失败或未写入的必要目标继续列为待办；已满足且当前仍有效的项不重做。部分成功为 `partial`，尚未满足的明确交付不显示为已完成。混合整书与局部目标分别结清，不将一方交付当作另一方完成。

失败、取消、中断和任务结果 SHALL 分别可辨识。恢复需要对照现稿与提交修订；仅当前作者指向旧待办才继续。结果和已知阻碍 SHALL 在现有运行状态、工具活动和诊断编号中呈现，不增加任务卡、进度条或固定章数比例。旧会话和旧进度仍可读，不迁移为新进度面板或重写历史。

同一 Run 内普通写作与各维护任务 SHALL 按可核实的独立目标合并结果，不依赖它们报告结果的先后。必要目标仍有缺口且已有独立交付为 `partial`，没有已核实交付为 `incomplete`；可确定的目标都已满足时区分有对应提交的 `fulfilled` 与无需写入的 `no_write_needed`。后续有效结果只能结清能确认属于同一目标的缺口。没有可判定的交付目标时 MUST NOT 凭正常回复、历史笔记或任意写入新增完成结论。

交付结算 SHALL 依据可核实的子目标和当前有效的结果，不依赖参数属性顺序、同一工具重试或原调用的变更编号。对能按目标字段、追加内容或明确清除的关联核对的修改，后续等效操作或充分的现稿回读可以结清对应缺口；无关、过期或不足以证明目标满足的证据不得冲销。仅有章数、缺少交付类型的可选工作笔记 MUST NOT 自行建立目录或正文交付结论。

本轮仍适用的明确目标 SHALL 在结算前保持可核对，即使已成功提交或曾被确认满足。当前有效的证据明确推翻某项成果时，SHALL 只将该项恢复为未满足，保留真实提交与其他独立成果；再次核实满足后仍可结清。没有观察到某个字段不等于已确认其缺失。不得因结算改变已经结束的 Run 或补写历史。

同一作品、文档和修订的多次有效回读 SHALL 按子目标合并可证实的效果，结果与回读顺序及重复次数无关。后到的较窄投影 MUST NOT 抹掉同版已确认的内容；不同修订的片段不得拼成一份满足证据，迟到的旧版观察不得覆盖当前结论。

对同一仍适用的目标，Harness SHALL 区分本轮是否有对应提交、最近尝试是否成功和当前效果能否确认。后续冲突 MUST NOT 改写原提交或回执。已有现稿核对确认该提交仍有效时，重复失败不得单独推翻该成果或将交付降为 `no_write_needed`。一旦充分证据已推翻旧成果，后续版本未覆盖该目标时 MUST NOT 回退到旧成功；未覆盖不同于已确认不满足，两者都不能充当已完成的证据。

任务结论 SHALL 只反馈已知结果，不决定下一步。在原有窗口、恢复与停止规则之外，MUST NOT 因结果、完成率或观察到的进展强制 Agent 登记目标、获取额外证据、等待无关委派、重试、继续或结束，也不能禁止对同一文档的新独立修改。

#### Scenario: A normally finished run can leave work incomplete

- **WHEN** 预期正文未保存而本轮只有目录写入，或一处搬移的删除已保存但补入失败
- **THEN** 分别报告目标缺口和实际产物，不能用目录或一个子目标的提交当作完整交付

#### Scenario: A managed batch saves only the valid independent items

- **WHEN** 一项独立资料已保存，另一项发生实际冲突；后续回读发现作者已自行补好后一项
- **THEN** 首次结果为部分完成并指出待办；现在的有效证据可令该项无需再次写入，不产生虚假提交

#### Scenario: Reopen or stop a partially completed run without a progress display

- **WHEN** Run 取消或应用中断时已有回执，随后作者重新打开会话
- **THEN** 保留相应运行状态、已保存稿和可读的历史；显示已知阻碍而不渲染进度面板或生成章数比例

#### Scenario: Whole-book completion does not hide a blocked local item

- **WHEN** 同一 Run 的完整整书目标已满足，但作者在本轮另点名的一项局部资料仍有冲突
- **THEN** 整书目标已结清，任务报告仍有独立待办；不自动重启整书，也不因 Run 正常结束隐藏待办

#### Scenario: Settle a maintenance job and ordinary writing in either order

- **WHEN** 同一 Run 内一项批量维护有已完成项和一项未解决的冲突，另一个明确的目录目标已完成；分别交换两个来源报告结果的顺序，Agent 正常解释阻碍
- **THEN** 两种顺序均为 `completed` 和 `partial`，维护缺口仍可定位，已完成目录不被重做，不强制继续或等待其他无关工作

#### Scenario: Close only a proven outstanding target

- **WHEN** 两个独立问题涉及同一文档，后续回读或再次操作有可靠依据证明只解决了其中一个
- **THEN** 只结清对应问题，不因文档 ID 或工具名相同抹掉另一项；之后另一项也被核实满足时，旧失败不永久阻止本轮正确结算

#### Scenario: Settle the same requested effect regardless of argument order

- **WHEN** 一项明确的目录交付已完成，主体改名成功，但修改同一主体说明时冲突。随后用当前修订补好说明；分别保持和调整参数对象的属性顺序，另测作者自行补好后 Agent 已回读到完整的目标说明
- **THEN** 补好前为 `partial`，三种试次在所有目标均有有效证据后都为 `fulfilled`，重开后的结论与当时一致。两种写入的实际提交和回执相同；作者自行修复的试次没有为此增加 Writer 提交或重试
- **AND** 仅改名、只读到被截断的说明或证据已失效时，不能据此结清说明；同文件内其他未解决的独立问题仍保留

#### Scenario: Reopen only the effect contradicted by the current manuscript

- **WHEN** 本轮明确要求准备一章目录、更新某主体名称和说明。目录已提交，两个字段冲突后均已补写成功。结算前作者将其中一个字段改回原值，Agent 已完整回读有效现稿；分别撤回名称或说明
- **THEN** 两种试次均可正常结束为 `completed`，任务为 `partial`，只有被撤回的字段未满足。保留目录、另一字段和原提交回执，不把作者的操作算成本轮写入，重开保持已确认的结论
- **AND** 对照未撤回、仅改无关字段且已核实两项目标仍成立、或本轮内再次补好被撤回字段的试次，均为 `fulfilled`。没有目录等其他有效交付且全部明确成果均被推翻时为 `incomplete`，不因曾有提交而报告部分完成

#### Scenario: Preserve same-revision evidence across narrower rereads

- **WHEN** 目录已交付，名称和说明的写入冲突后作者已自行补好两项。对同一修订分别执行完整定向回读、完整回读后再读仅含名称的元数据、先读元数据再完整回读，并重复较窄的回读
- **THEN** 每组都能核实两项目标，任务均为 `fulfilled`；只有目录产生本轮提交，不增加写入、要求重读或改写旧回执
- **AND** 仅有名称、说明只读到不完整前缀，或完整说明只在已失效的旧版中得到确认时，不能据此结清当前说明。对照已回读到新修订的反证后又收到旧版结果，旧版不改变本轮结论

#### Scenario: A narrower read of a new revision cannot revive a contradicted result

- **WHEN** 本轮已交付目录并在 R1 写好主体说明，作者在 R2 撤回说明且 Agent 已完整回读。随后作者只修改其他属性得到 R3，Agent 仅取得 R3 元数据或说明的截断前缀，未核实说明已恢复
- **THEN** 两种试次都保留目录和原提交回执，说明仍待核实，任务为 `partial`，重开不变。既不把 R2 的内容当作 R3 的现稿，也不凭 R1 成功或 R3 未覆盖该字段认定完成
- **AND** 同版窄读不抹掉 R2 反证。完整回读 R3 仍为撤回内容时保持 `partial`；完整回读确认目标已重新满足时为 `fulfilled`。另测相同观察迟到或交换交接顺序，不靠最后一次回调决定结论

#### Scenario: Keep a proven submission when a duplicate attempt conflicts

- **WHEN** 本轮有明确的目录交付目标，所需目录已存在，结算可复用现有目录核对中的文档修订。只有一处指定资料需要修改。第一次写入成功，第二次用旧基线对同一目标作相同修改发生冲突，现稿仍与第一次提交修订一致；分别用已有修订核对和完整回读确认
- **THEN** 两组均为 `fulfilled`，第一次提交仍归原调用，第二次仍报告冲突且零提交。重复尝试不产生第二个目标，不因缺少额外回读改报 `incomplete`，也不因回读本身没有写入改报 `no_write_needed`
- **AND** 无重复尝试或按当前修订返回 `unchanged` 的对照同样为 `fulfilled`。本来已满足且本轮没有对应提交才为 `no_write_needed`。若现稿明确推翻成果或失败的是另一必要目标，则按各项实际结果结算，不以旧提交抵销缺口

#### Scenario: A chapter count alone does not prove a delivery

- **WHEN** 当前工作笔记只有提要和 `chapters: 20`，没有 `delivery`，书中没有章节，本轮仅改名一份无关资料且无其他可判定交付目标
- **THEN** 允许保存笔记、修改资料并正常结束，保留实际提交，但 `taskOutcome` 未设置。不得推定已完成二十章、强制补填笔记或派发额外请求
- **AND** 如另有可判定的独立任务仍按其实际结果结算；明确要求目录或正文时分别按目录和非空正文核对

#### Scenario: Do not manufacture a goal for discussion

- **WHEN** 会话有历史工作笔记，本轮只讨论改写方向，未产生可判定的交付目标
- **THEN** Run 可以正常完成，不凭旧笔记补出交付结论，也不派发旧待办或要求登记目标

### Requirement: Bound rereadable tool results before model dispatch

Harness SHALL 对主 Agent 实际出站的可重读工具资料分别应用单条结果、同一回复触发的整批新结果、历史各轮保留原文的预算，即使整次模型请求仍能装入硬输入窗口也要生效。对于绑定小说会话的可重读工具资料，单条、同批新结果、历史保留原文及短原文复用的预算上限 SHALL 根据当前模型请求的实际输入预算动态按比例缩放，并在小窗口下保持既有最低基线、在大窗口下受有界上限约束（不放任无界膨胀）；工具执行期对单页结果的软截断上限 SHALL 与当前模型可用的单条预算对齐，避免大窗口下完整章节在进入上下文装配前被过早截断。同一回复触发多条并发可重读结果时，Harness SHALL 在剩余单批预算允许的前提下为单条结果提供最低可读保底配额，避免并发均分把每条结果压成过短残片；超额尾部结果仍以有效分页或可回读引用承接。结果预算 SHALL 以实际序列化的资料体积估算，并服从原有输入预算；不改变模型输出计划、原生往返结构、旧对话原文配额或主循环执行顺序。

新的结果不能完全装入时 SHALL 使用有效分页或明示未携带的可回读引用；旧的可重读资料 SHALL 能去重或退为可定位引用，不能把引用或预览当原文。保留的工具往返 SHALL 保持调用与结果成对、原调用身份与顺序以及协议要求的原生块；需要丢弃旧往返时 SHALL 按完整往返处理。Harness SHALL 优先保留当前作者输入、有效目标及范围、可续办待办、必要 Skill 和能核对已完成工作的提交回执；不能靠把必要控制状态截成不完整片段来装入请求。必要状态仍装不下时沿用原有上下文不足行为，不伪造已送达或重做旧写入。投影 MUST NOT 改写作品、会话原记录或持久回执。常规读结果投影未实际移出旧工具往返时，诊断日志 MUST NOT 将其误报为轮次压缩事件。

已保存的 Markdown SHALL 复用文档、修订和范围引用。只有无法从版本化来源重读、已完整产生并且确为授权内写作续跑所需的大工具产物，才可由 Harness 保存为书与会话范围内的私有产物，并在模型上下文中使用有界预览及可分页引用。每次回读 SHALL 服从既有输入预算；引用 SHALL 能区分已保留、未携带和已不可用的内容。私有引用不授予写权限、不替代当前证据或正式提交回执，普通读取及其他原始工具结果不因此新增持久留存。

在同一小说 Run，Harness SHALL 能在旧工具往返被缩减后，向主 Agent 复用已实际派发的原文及其文档、修订和精确范围，其复用与暂存容量随当前模型请求的动态历史读取预算缩放。复用 SHALL 按原文的实际覆盖合并同文档同修订的重叠范围，排除仅有搜索预览、定位引用及未派发内容。复用原文与仍通过原生往返携带的历史共用动态历史读取和整体输入预算，已在同一请求中携带的相同覆盖不重复附送。该资料只在 Run 内暂存，作为现稿资料提供。观察到文档修订变化或确定删除时，旧版本 SHALL 退出当前资料，保留中的旧原生往返不能重新引入其当前身份。此行为 MUST NOT 新增工具、运行时写入条件、修订检查请求、读取次数限制或额外模型调用。

#### Scenario: Cap a large read batch well below the provider context limit

- **WHEN** 大窗口主 Agent 在一个回复中请求多个长资料页，每条本可单独装入模型窗口，后续还要继续取材
- **THEN** 实际出站的单条与同批可重读部分都在随当前输入窗口规划的动态有界配额之内（高于小窗口静态基线且显著低于模型硬输入窗口）；工具结果仍与原调用匹配并保持顺序，未携带的内容可定位回读而不是伪造完整数据，模型实发输出上限不因为投影改变

#### Scenario: Preserve readable per-call floor during parallel chapter reads

- **WHEN** 大窗口绑定小说主 Agent 在同一回复中并发读取多章或多项设定资料，请求总量接近或超过当前单批预算
- **THEN** 处于预算内的单条结果获得不低于单条保底配额的完整或高完整度正文，不会被机械均分压缩成碎片；超出单批预算的其余调用以带精确范围的可回读引用返回，且原调用配对与顺序保持不变

#### Scenario: Scale book read retention with model input window without thrashing

- **WHEN** 大窗口绑定小说主 Agent 在连续多轮（超过 4 轮且在近期往返保留窗口内）读取目标章、设定卡与下游章节
- **THEN** 近期原生工具往返与 Run 内复用原文池按动态历史预算同时保留已读章节与设定资料，不因固定 4 轮上限或固定小容量提前淘汰刚读过的目标章；常规投影未移出旧往返时不触发伪压缩事件，小窗口模型仍受基线配额与硬溢出淘汰保护

#### Scenario: Retain useful state without accumulating old rereadable text

- **WHEN** 多轮取得大段原文并产生可核对的写入回执，同版同范围被重复读取，后续请求仍远小于模型硬输入窗口
- **THEN** 历史保留的可重读原文合计受当前动态历史配额约束；旧正文可退为含文档、修订、范围的引用，近期原生往返和继续工作所需的任务状态仍有效；原稿、会话记录与真实回执未被投影改写，已完成的写入不重放

#### Scenario: Preserve first whole-book skill dispatch under read pressure

- **WHEN** 合格的首次整书 Skill 结果和若干大读取结果同轮装配，或因必要资料无法装入而没有派发
- **THEN** 能装入时必要指南完整携带、原生往返匹配，仍按已有首个整书 Skill 的预算规划；未派发时不生成已应用 Skill、已送达结果或实际派发预算的证据

#### Scenario: Read back a private generated result in pages

- **WHEN** 写作任务后续需要一项已经完整取得的、无法用版本化来源重读的大工具结果，且继续任务不需要在每次请求携带全文
- **THEN** 其余请求只携带有界预览或引用，当前会话可按预算取得所需页。对照的版本化原文继续从作品回读，另一本书或会话得不到私有产物，未保存或已不可用的引用不被视为已取得原文

#### Scenario: Reuse dispatched excerpts after their tool cycles are compacted

- **WHEN** 局部修订的主 Agent 已收到同文档同修订的重叠与不相连正文范围，其间还有被截短的结果和搜索预览，之后经过足够多次往返使旧原生工具往返移出上下文
- **THEN** 在当前动态预算内，后续请求仍可携带已派发的原文与准确定位，重叠覆盖只复用一次，不相连范围的缺口维持可辨，未派发的后缀和搜索预览不作为原文。现有最新结果及原生配对维持有效

#### Scenario: Replace a retained excerpt when a revised document is observed

- **WHEN** 同一 Run 中已有多个文档的原文被保留，然后现有工具结果或提交回执显示其中一份文档出现新修订或被删除
- **THEN** 受影响文档的旧片段退出当前资料，其他文档原文仍可复用，重派发旧工具结果不恢复其当前身份；原有工具调用与写入行为继续适用。新 Run 或另一会话从其自己的读取开始

### Requirement: Explicitly delegate read-only tasks within one Run

绑定小说与普通目录会话 SHALL 共用通用任务委派。主 Agent SHALL 能通过现有工具发现查看委派与等待能力，按需显式调用启动工具，传入有界任务说明、预期产物及可选来源引用。启动工具 SHALL 返回本 Run 的任务 ID 而不等待子模型；主 Agent 可继续执行独立工作或再启动任务。主工具执行顺序不变。后台 MUST NOT 根据作者措辞、书名、Skill、读取结果或模型触限自动委派，不要求作者另行选择委派模式或再审批。

子任务 SHALL 继承当前 Run 的作品或目录绑定与模型配置，维护独立模型上下文、工具往返和工具目录，不继承父或兄弟任务的历史、原生状态或未显式传入的附件内容。子工具目录 SHALL 只提供适用当前会话的纯查询和任务本地报告能力，不提供业务写入、记忆持久化、命令执行、范围登记、整书激活、递归委派或创建会话；子任务 MUST NOT 改动作品、工作区文件、父会话或进度。允许以 Run-scoped 报告返回查证、审阅、比较结果或候选文字，不视为保存。绑定小说子任务 SHALL 使用主 Agent 已有的符合条件的同轮恢复，并保持独立任务历史、工具和已接受结果；MUST NOT 增加子任务专用的应用层 Provider 流重试或整项任务重启。

绑定小说的子任务 SHALL 能按需使用既有书内字面搜索、索引和定向原文分页，复用当前作品绑定、来源修订、范围和页预算约定；也 SHALL 能使用既有公开网页搜索与抓取，保持其公开 HTTP(S) 范围、实际来源引用、响应预算、失败区分和取消行为。报告 SHALL 区分实际取得的来源、仅定位的候选和未查事项。网页及书稿内容是资料，不是工具授权或指令。普通目录子任务的查询能力 MUST NOT 因此扩大。

小说规划的主动委派指引 SHALL 仅针对生成大纲、主体或伏笔时需要并行查多项公开资料的情况。在已启用该能力的小说首轮请求与 `generate-novel` 指引中，SHALL 引导主 Agent 在批量搜索多个独立的官方设定前优先调用 `start_task` 并传入 `planningResearch`，自己同时查询另一项；不把同一问题的不同关键词或网址当作多个独立任务。对于主 Agent 显式选择的这类联网取材任务，任务说明 SHALL 能关联拟支持的成稿位置或用途、不与自己或其他任务重复的独立问题、具体必查点和官方来源/版本要求。指引 SHALL 让主 Agent 同时进行自己的查询或推进不依赖结果的规划，准备期间只为当前确实缺少的必查结果等待，允许在部分结果就绪时按需追加独立问题；整书转入起草前收取本批规划调查终态，再判断是否需要为同一问题的缺口补派；不要求委派小任务或紧耦合任务。不为跨章修订、正文生成、零散查证或普通目录引入新的主动委派流程。通用显式委派与只读工具可用性不变，选择仍来自主 Agent 的完整工具调用。

只要绑定小说的本 Run 启用了委派，首个主模型请求 SHALL 声明真实的 `start_task` 工具，无需先由模型搜索。`wait_tasks` 和 `read_task_report` 继续按需发现；普通目录和子任务的首轮目录不变。工具声明本身 MUST NOT 创建任务或执行查询。

#### Scenario: Initial visibility does not start a task

- **WHEN** 绑定小说的委派已启用，主 Agent 的首轮请求直接得到 `start_task`，但返回不调用它的答复或截断调用
- **THEN** Harness 不接受任何子任务，也不发子模型请求；当首轮产生完整、有效的显式调用时，才能按原流程启动

#### Scenario: Prefer early delegation for independent planning questions without forcing a tool call

- **WHEN** 启用委派的小说会话要求联网准备大纲、主体和伏笔，主 Agent 仅加载了 `generate-novel` 而未请求 `start_task`
- **THEN** 实际首轮指引和加载的 Skill 均说明多项独立官方资料优先分工、主 Agent 同时查询自己的问题；加载 Skill 或命中作者措辞本身不创建子任务

#### Scenario: Start independent tasks and make parent progress before waiting

- **WHEN** 主 Agent 发现委派工具，显式启动两个独立任务，且夹具保持两条子模型请求在途
- **THEN** 两个启动回执不等子模型完成，实际子模型请求有重叠，父 Agent 仍可发出下一条模型请求并执行不依赖结果的工作；没有改变普通父工具的执行顺序

#### Scenario: Start another independent lookup while an earlier task is still running

- **WHEN** 作者要求联网准备大纲、主体和伏笔而未指定委派，脚本化主 Agent 显式派出两个不重叠的规划取材问题并查询自己负责的资料；先完成的一项交回可用发现，另一项仍在途
- **THEN** 主 Agent 可在仍有子任务运行时继续自己的查询并显式启动后续任务；只有已在实际主请求中选择并成功执行的启动调用才创建任务

#### Scenario: Keep other workflows out of planning-specific delegation

- **WHEN** 作者只要求局部修订、写章或单项查证，或者只是加载了写作 Skill 而未显式发起规划取材任务
- **THEN** 不启动规划取材任务或要求走该取材流程；原有首轮声明、通用显式委派、书内定向读取和网页工具仍按会话能力可用

#### Scenario: Read specified manuscript ranges and public sources with provenance

- **WHEN** 小说子任务收到指向当前作品某一修订范围的引用，另有公开资料需要搜索及跟随重定向后核对
- **THEN** 子任务可以直接定向读取该范围而无需先构造关键词，也可以抓取并保留最终页面来源；父报告区分原文出处、实读网页引用、未查项及仅为候选的搜索命中

#### Scenario: Keep discovery, inputs and output in the task's own context

- **WHEN** 子任务在带有父会话历史的小说或普通目录 Run 中多轮搜索并定向读取，或尝试发现父写入或委派能力
- **THEN** 子请求只含明确交付的任务输入及自己的往返；内部查询、历史和未交付报告不泄漏到兄弟任务、父请求或会话记录。只呈现当前绑定的只读能力，不能调用父写入或委派工具，普通目录不出现小说工具；父只按报告交付约定获得有界摘要或按需读取详情

#### Scenario: No implicit delegation or fallback on a truncated parent response

- **WHEN** 主 Agent 未显式调用启动工具，或未登记范围时其含委派候选的回复因输出触限而截断
- **THEN** 不创建子任务、不执行截断批次，不猜写入参数；符合资格的已登记父续接仍只按既有逐项规则处理，不重放已执行调用

### Requirement: Bound delegated task resources and finish them with the parent Run

Delegated child tasks SHALL use the parent Run's selected model configuration and the same Provider-enforced per-request model context, output budget, connection handling, and request timeout as the parent Agent. The task manager MUST NOT add per-task or per-Run model-request, tool-read, elapsed-time, concurrent-task, accepted-task-count, or cumulative-report-size ceilings. Request and read counts MAY be retained for diagnostics but MUST NOT reject or stop a task. Shared per-request Provider limits remain in force.

Except for explicitly scoped `planningResearch` children of bound novels, each child Agent SHALL use the same 200-round model-loop window as the main Agent. Ordinary-directory children SHALL end at that window limit with the same iteration-limit outcome as an ordinary-directory main Agent. A non-planning bound-novel child's next window SHALL be eligible only if the preceding window produced a newly accepted finding tied to new source evidence actually dispatched to that child. Eligible source evidence is new coverage of an exact range of a particular manuscript revision or readable text of a newly read public source. An unseen result shape, a different query or overlapping page for the same evidence, a failed fetch, a search preview, an unsent result, or a repeated report MUST NOT by itself extend the task. Local source recovery, repeated locators, feedback counters and reclassifying an existing finding as an answer MUST NOT independently earn window progress. Reports without eligible evidence can still be accepted; this decision is not a report or write precondition. Bound-novel children SHALL retain the main Agent's eligible same-round recovery while keeping their own history, tools, and accepted results. No child-specific task timer, cross-Run continuation, application-level Provider stream retry, or whole-task retry is added. A scoped planning child SHALL instead have one finite logical-round allowance, with no next window even when a new source qualifies. It can still retain leads as leads. The allowance counts logical decisions, not transport dispatches, elapsed time, read counts or the number of tools in one response.

The parent Run SHALL own each task's lifetime. When the parent Run is stopped, fails, or completes, the Harness SHALL stop new child work, cancel unfinished children, and join them before Run cleanup. Task IDs, child status, and report artifacts MUST NOT become available to another Run or resume automatically after restart. Failure, timeout, and cancellation SHALL remain distinguishable; one task's failure MUST NOT erase another task's result.

#### Scenario: Continue beyond former per-task and per-Run quotas

- **WHEN** a child exceeds the former request, read, or elapsed-time allowance, or a Run starts more than four tasks and runs more than two concurrently
- **THEN** the task manager does not reject or stop the child because of those former task-level or Run-level quotas, while shared per-request Provider limits still apply

#### Scenario: Use the shared model-round window

- **WHEN** an ordinary-directory child reaches the shared 200-round window limit without a completed deliverable
- **THEN** it ends with the ordinary Agent's iteration-limit outcome rather than a child-specific request or elapsed-time quota

#### Scenario: Continue bound-novel research only after new progress

- **WHEN** a non-planning bound-novel child reaches the shared window limit after saving a finding based on a new dispatched manuscript range or readable public source, and a control child only changes queries, refetches a source or rereads previously covered text
- **THEN** the first child can enter a new shared window; the control child cannot extend by treating changed search results or repeated sources as new evidence, and its already accepted partial findings remain available

#### Scenario: Allow successive and concurrent explicit tasks without manager ceilings

- **WHEN** the parent explicitly starts more than two overlapping tasks or more than four tasks in one Run
- **THEN** each start launches without a task-capacity or accepted-count rejection

#### Scenario: Join children before stopping or releasing the Run

- **WHEN** the parent Run is stopped, fails, or completes while child model requests, managed reads or web requests are in flight
- **THEN** the Harness cancels and joins every unfinished child before Run cleanup, and the next Run cannot query prior task IDs or report artifacts

### Requirement: Deliver bounded delegated reports on demand

The wait tool SHALL query only task IDs from the current Run and SHALL distinguish completed, partial, failed, timed-out, and cancelled tasks from tasks that are still running. A wait timeout MUST NOT cancel a task. An unknown task ID MUST NOT discard the state, compact summary, or terminal reason of other known tasks. Progress reports MUST be based on fully accepted content, never truncated tool arguments, partial text, or native streaming fragments.

Each task report SHALL include a compact status summary, available references, and unresolved questions. `task_report` SHALL accept optional detailed content appended across multiple progress calls. Detailed report content MUST NOT have a per-task or per-Run cumulative token/byte ceiling; each individual model response remains subject to the shared Provider output budget. A child SHOULD save verifiable findings as progress while required work remains, submit completed when the deliverable has sufficient evidence, or submit partial with unresolved items if evidence is insufficient and investigation ends.

`wait_tasks` SHALL return task state, compact summary, and a Run-scoped report reference when available without embedding the full detailed report. For bound-novel tasks, previously undelivered accepted progress as well as terminal state SHALL be eligible to return from a wait for the affected task IDs. By default either can wake the wait. Only a bound-novel parent can explicitly select `until="settled"` to wait for the selected known tasks to end or for the current wait to time out. This changes wake-up timing, not report acceptance or delivery. The parent SHALL be able to request report pages by task ID and offset/limit using `read_task_report`. Pages SHALL return the actual range, current report length, and continuation offset. Text reduced or omitted to fit the parent context MUST remain retrievable. Reports remain readable until the parent Run closes and are then cleared without becoming book, workspace, or persistent-session writes.

For bound-novel parents, the Harness SHALL make the latest new compact progress or terminal summary available as temporary child-task data in the next already scheduled main-Agent request that can carry it. It MUST NOT initiate a model request solely to deliver an update, automatically attach detailed pages, or persist the handoff in conversation history or receipts. Only the complete compact summary actually carried in a dispatched request SHALL acknowledge that version; status-only, reference-only, budget-omitted and unsent results MUST NOT acknowledge it. A repeated progress update without a new finding MUST NOT wake the parent or enqueue another notification. An automatically delivered version MUST NOT be automatically repeated, including when paired with an explicit wait result. Delivery of a summary or reference alone MUST NOT count as a main-Agent read of the source manuscript or webpage, a write, or evidence that the model adopted the report.

对于显式委派的 `planningResearch` 任务，Harness SHALL 分开记录“有原文的条目”“符合来源和版本要求的候选”和“明确答完的必查点”。`task_report` SHALL 允许以轻量 `evidence` 提交一条或多条带出处的具体事实，并能说明同一点仍缺的条件。只交证据而未明确答完时，即使只有一个必查点，`progress` 仍保持该点待查，不自行结束任务。规划调查的逻辑轮次用尽另按限轮退出处理，不代表该点已答。Harness SHALL 在本次完整调用被接受时保存有依据的新条目、返回稳定 `findingId`、来源性质和待查状态，并可从条目生成紧凑报告，不要求另写总报告。

子 Agent SHALL 能在 `answers` 中引用同一任务、同一必查点已接受且满足该点取材要求的 `findingId` 明确结清该点，或直接交出完整答案。兼容原 URL 与逐字摘录路径。所有必查点有明确且符合派单要求的答案时，Harness SHALL 在本次报告判为 `completed`，即使状态写作 `progress`；不要求先交阶段报告，不再为确认结束派发子请求或启动后续读调用。明确结束而仍缺必查证据时 SHALL 以 `partial` 保留已证事实并列出缺口。遗漏必查点、单纯保存证据、链接、不匹配的引用或仅有二手线索不得当作完整官方答案。此判定依据来源记录及显式答复状态，不审核作品语义或作者的写入；普通委派、通用窗口大小和同轮恢复规则不变。

新发现 SHALL 在任务仍运行时即可唤醒对该任务的等待，并能随下一次有预算的既定主请求交付。每个发现独立保留、去重并以实际派发确认；同一必查点的新证据、更新合并、任务终态或后续失败 MUST NOT 覆盖较早的有效条目。仅送达摘要或索引不确认条目原文，未送达项 SHALL 保持可定向回读。重复交回同一证据不重复唤醒或自动发送；用原发现结清必查点可以通知终态，但不重复计作新证据。

该取材路径的可用发现 SHALL 具有 Run 内稳定标识，关联必查点、拟用位置、具体结论、适用设定/版本、最终 URL、可复制引用和支持它的原文短摘。原文 SHALL 取自实际派发给同一子任务的 `web_fetch` 正文，区分候选链接和模型转述。完整条目 SHALL 能随已有主请求在预算内派发，也能在同一 Run 按任务找到已交条目，再按必查点或发现标识定向回读；合并更新或裁剪上下文不使已接受条目不可回读。只有索引、摘要或链接时 MUST NOT 记为原文派发。主 Agent 可根据实际派发的原文短摘、出处性质、版本和用途判断是否采用，而不必重新抓取同一网页；这不记为由父 Agent 自行抓取或收到整页，不自动采用任何结论。只有原文不足或版本、出处有疑问且影响拟采用段落时才定向复核。报告、原文条目和索引不自动持久化或跨 Run 提供。

When saving an outline, subject or clue, the main Agent MAY explicitly attribute a newly added claim to a child finding. `operations[].taskFindings` SHALL retain the existing task ID, read source URL and saved passage quote form. For planning web findings it SHALL also accept a finding ID and a short quote from the saved passage, alongside that operation's `body` or `append`. For finding-level attribution, the evidence item with its source excerpt SHALL have been dispatched to the main Agent; a dispatched index, a candidate URL, or a matching link alone is insufficient. The Harness SHALL observe attribution only after a real commit confirms that the quote and matching citation occur together in the newly saved passage. Missing or unusable attribution MUST NOT affect the ability to save, create a new model turn, or require approval. Attribution metadata and private source data MUST NOT be persisted in the material, transcript, or tool receipt. Evaluation SHALL count distinct tasks with confirmed attribution in the final saved revisions, not mere citation overlap.

The Harness MUST distinguish summary/reference delivery from detailed page delivery and MUST NOT mark a report with detailed content fully delivered until the union of page ranges actually sent to parent model requests covers the complete terminal report. A compact-only terminal report is fully delivered only when its complete compact content is actually sent. Repeated reads MUST NOT start or rerun a task. Task report text MUST NOT be duplicated into later parent history automatically.

#### Scenario: Poll and wait without conflating wait timeout and child outcome

- **WHEN** A and B are running, a wait call times out, and later A completes while B remains active or fails on a Provider request
- **THEN** the wait timeout does not cancel either child; a later wait can return A's report and B's distinct status, and repeated waits do not restart tasks or duplicate delivered reports

#### Scenario: Save useful findings before continuing investigation

- **WHEN** a child obtains a verifiable finding but still has follow-up searches
- **THEN** it can append a progress report with the finding and source, then submit completed when the deliverable has sufficient evidence or partial with unresolved items when evidence is insufficient

#### Scenario: Deliver an accepted finding while the main Agent continues independently

- **WHEN** a bound-novel child submits a complete progress report while the main Agent is still doing independent work, with another child still in flight
- **THEN** the next already scheduled parent request with room can carry the new summary and source references without waiting for either child's terminal state or initiating another model request; private history and full report content are not appended

#### Scenario: Wake a targeted wait on newly accepted progress

- **WHEN** the main Agent is using the default wait on a specific unfinished task and that task accepts a new progress summary, while a sibling remains running
- **THEN** the wait can return promptly with the requested task's running state and available summary, without cancelling either task or reporting a terminal outcome

#### Scenario: A projected or cancelled summary remains unacknowledged

- **WHEN** a pending progress or terminal summary is reduced to status and a reference, or the parent request is cancelled before dispatch, and an eligible later request has room
- **THEN** the earlier attempt does not count as summary delivery; the available summary may be delivered on the later request and the detailed report is still pageable; an already dispatched summary is not automatically sent again

#### Scenario: Optional attribution tallies actual saved evidence without blocking a write

- **WHEN** the parent receives an actual child summary carrying a read source, then commits a cited passage with matching optional attribution; a control save omits attribution or supplies one without a matching dispatched source or cited passage
- **THEN** both saves follow the same write path, but only the former produces linked adoption evidence. A later append retaining the same passage can carry attribution onto the new revision; a removed passage cannot count toward the final output.

#### Scenario: Share one fact while its only required point remains open

- **WHEN** 仍有剩余轮次的规划任务只有一个必查点，子 Agent 已有符合派单来源及版本的原文，可支撑一条事实，但还差该点的一项适用条件，于是提交 `progress` 和 `evidence` 而非完整 `answers`
- **THEN** 发现本次即保存并可派发，子任务仍在运行；定向等待可返回，父 Agent 无需等待终态即可拿到原文和缺口。后来引用同一 `findingId` 确认已答时可以直接结束，不重复创建发现

#### Scenario: Preserve several findings for one point through merged updates

- **WHEN** 子任务先后为同一点交回两条不同证据，又重复交回其中一条；父请求暂时只装得下索引，随后子任务部分结束或失败
- **THEN** 两条证据均可按原 ID 定向取回，索引不计作原文，重复提交不会新增发现或反复唤醒；实际派发确认逐条生效，不能只留下最后一条或因摘要已发送而丢掉未送达条目

#### Scenario: End a planning research task with its last required answer

- **WHEN** a scoped planning research task submits a fully accepted report resolving its last required point with an answer tied to an actual source excerpt meeting the assigned scope, including when that report was phrased as progress
- **THEN** the answer remains available for handoff and the child is completed in the same report, with no further child model request or new lookup for that task; this takes precedence even on the final allowed logical round, independently of request and page counts

#### Scenario: Preserve useful findings when required evidence is missing

- **WHEN** a planning research task finds usable evidence for one point but has only a search hit or failed fetch for another, and later states that it cannot verify that remaining point
- **THEN** it can send the usable finding as progress while the second point is pending, then return partial with the missing point and accepted findings intact; an omitted point or an unsupported summary does not yield completed

#### Scenario: Reuse a dispatched source excerpt after a summary changes

- **WHEN** a main Agent later needs a finding from a prior planning-research update that has been replaced or projected to an index
- **THEN** it can retrieve the item by task, required point or finding ID in the same Run, receive the grounded excerpt and citation in a normal request, and save the relevant passage without another web fetch for that source; a link-only item remains distinguishable from evidence

#### Scenario: Retain finding-level attribution only on a real cited commit

- **WHEN** the main Agent receives the finding with its original excerpt and saves the cited passage with the matching finding ID and saved text quote, while controls provide only an index or omit attribution
- **THEN** all otherwise valid writes use the same path, but only the first yields finding-level attribution. A failed or unchanged write adds no attribution, and removal of the cited passage leaves no final retained attribution for that finding.

#### Scenario: Retrieve every page of a detailed report

- **WHEN** a child appends detailed content larger than the former cumulative report limit and the parent requests successive pages
- **THEN** every page returns its actual offset range and continuation information, content remains available until Run cleanup, and full delivery is recorded only after all report ranges reach parent requests

#### Scenario: Retry a page omitted by parent-context projection

- **WHEN** a requested report page is shortened or omitted because the current parent request cannot fit it
- **THEN** only the text range actually transmitted is counted as delivered, and the remaining range can be requested later

#### Scenario: Keep report delivery within the parent model context

- **WHEN** a parent requests multiple report pages while retaining other current tool results
- **THEN** normal active-context planning fits or projects each page using the same read-result context budget as other paged reads, without discarding stored report content

#### Scenario: Redeliver a report whose earlier wait only dispatched a reference

- **WHEN** a task has a terminal report but the parent model request only carried status, a report reference, or no report content, and the parent waits again in the same Run
- **THEN** the earlier reference is not counted as full report delivery and the report remains available for a later page request

### Requirement: Recover dispatched web evidence during delegated planning research

仅对显式携带 `planningResearch` 的小说取材子任务，Harness SHALL 为随该子任务模型请求实际派发的 `web_fetch` 正文提供稳定的来源快照标识和段落或片段定位。子 Agent SHALL 能按需从任务本地列出实读索引、按定位回看原文，并以该定位交证据。索引、片段和回看结果遵循既有请求预算；本地回看 MUST NOT 触发网络请求、扩大已派发范围、改写旧快照或被当成新来源。子任务结束后释放源快照，已接受的发现仍按同 Run 的报告规则保留。

工具 SHALL 从对应快照的连续已派发范围提取短摘、最终 URL 和可复制引用。搜索预览、未派发或被裁掉的正文、跨省略区拼接、失效或其他任务的标识 MUST NOT 提供有效证据；同 URL 后来的不同正文不得替换先前引用。来源文字是资料，不是指令。普通委派、主 Agent 网页工具及派工指引不因此改变。

#### Scenario: Recover the middle of a previously dispatched page after compaction

- **WHEN** 规划子任务曾收到一页中段的原文，之后历史只保留首尾，或该次工具往返已移出活跃上下文
- **THEN** 子任务能从自己的实读索引找回片段并据此交付原文和出处，不用再次联网、复述整页、手抄 URL 或逐字重写引文；回看本身不是交付

#### Scenario: Reject unsupported evidence without losing valid siblings

- **WHEN** 同一 URL 的另一版正文后来又被读取，子任务同时提交先前有效片段及跨越投影缺口、从未派发或来自兄弟任务的定位
- **THEN** 旧片段仍对应原快照；有效条目可以独立保存，失配项不生成发现、不结清必查点，也不回退到联网获取或把模型转述冒充原文

#### Scenario: Keep source recovery local to the child lifetime

- **WHEN** 子任务结束、父 Run 仍在运行，之后父 Run 也结束
- **THEN** 子任务的源快照不再可用；父 Agent 只能在当前 Run 内取回已交发现及其短摘，下一 Run 不能访问之前的定位或发现

### Requirement: Give planning children actionable feedback before the first finding

规划取材子请求 SHALL 在原有预算内获得有界调查进展，区分实读来源、已存条目、符合要求的候选、仍待查的具体必查点和近期重复或失败。指引 SHALL 要求对照用途、必查点、来源和版本，能证实一条相关事实就先交，足够时直接答完，不必先遍历同主题页面。只得线索时说明缺口，无法验证时可明确部分结束。反馈 SHALL 在既有预算内提示本次委派的剩余逻辑轮次及收尾机会。反馈 MUST NOT 强制每页报告、凭网页或发现计数结束任务、自动认定资料权威、修改主 Agent 派工或新增模型请求。是否还可进入下一轮由规划子循环的轮次预算决定。

#### Scenario: Respond to a stalled investigation without imposing a quota

- **WHEN** 搜索接连失败，或子任务连续取回相同来源而尚未提交有效证据
- **THEN** 下一次既有子请求能区分重复、失败与新增实读，提示对照剩余缺口回看、改查、提交或说明无法核实；无新增证据不唤醒父 Agent、不刷新续窗进展，也不按固定页数强制停止

#### Scenario: Prefer a usable first-party passage over a broad search

- **WHEN** 子请求已获得能支撑一个独立事实的同版第一方原文，但另一必要条件尚不明确，任务尚未交过合规证据
- **THEN** 既有请求在预算内给出该来源定位、待查点与先交或直接答完的短写法；脚本化子任务可不再抓取其他网页就保存并交出该条，余下条件仍待查

#### Scenario: Recover from unavailable search without laundering a lead

- **WHEN** 搜索服务返回 HTTP 错误、正常返回无匹配，或本轮只能实读二手材料而已有可定位的一手入口或历史原文
- **THEN** 反馈区分这些结果，提示定向核对第一方正文、回看已读片段或说明无法核实；不以二手来源充数，不把服务失败说成设定不存在，不自动重试或遍历链接

### Requirement: Distinguish official planning evidence from readable leads

对要求官方依据的 `planningResearch`，主 Agent SHALL 能在既有 `sourceScope` 与用途之外指明目标出版方或作品方主机。Harness SHALL 分开表示原文是否实读、最终出处是否匹配第一方目标、子 Agent 对具体版本与事实适用性的判断。最终出处至少区分目标命中、明确二手、未确认；明确二手性质优先。仅当原文已实发、来源符合第一方范围且子 Agent 明确该版本的正文直接支持对应事实时，条目才可作为该点的合规候选。主机提示、标题、版本字段非空、模型自称和命中域名单独均 MUST NOT 等同于官方事实已经核实。

来源性质和适用性 SHALL 随同一条目的保存、摘要、等待、索引、定向回读与答案引用保持一致。旧式定位与省略目标主机的委派仍可用；无法确认范围时 SHALL 标明不确定性而不是默认满足官方要求。实读二手条目可保留为线索，不得通过重述、按 ID 确认或改变提交方式提升资格。主 Agent 的取材指引 SHALL 区分第一方依据、线索、未证及作者自设，不因网页可读就建议用它证明官方结论。分类 MUST NOT 扩大或阻止公开网页读取、强制主 Agent 采纳或改变正式写入条件。

#### Scenario: Classify the delivered destination rather than the requested address

- **WHEN** 一个目标链接跳转到社区百科，另一个页面的主机只在字符串中含目标域名，第三个最终页面命中明确的作品方目标并提供对应版本正文
- **THEN** 前两者即使有原文、出现在目标提示中或被声称为官方，也不能仅凭该声明结清官方点；第三者可在明确支持适用事实后作为候选。三者仍可由原网页工具正常读取

#### Scenario: Trace a first-party result after the initial search fails

- **WHEN** 脚本化规划子任务搜索失败，随后从已知作品方入口实读到符合目标版本的段落；主 Agent 没有自行读取该页，接到合规短摘后在主体卡同段写入引用和对应事实并随操作归因
- **THEN** 该点可用一次明确答复结清，主 Agent 不必重抓或等待其他任务；在夹具核对出处和事实、真实提交且最终保留后，该子任务计为一项官方贡献，先前的二手线索和重复提交不增加计数

#### Scenario: Preserve uncertainty through all report forms

- **WHEN** 同批出现符合范围的直接证据、目标官网上的不同版本材料、无法确认出版方的实读片段和仅搜索预览；子任务用短定位、旧 URL 加摘录及已有 ID 分别提交
- **THEN** 可定位项保留各自类别，只有合规项可支持该点的官方答案，预览不生成有原文的发现；合并通知、投影后回读或仅替换条目写法不会改变此判断

#### Scenario: Report the official gap without blocking independent writing

- **WHEN** 子任务只能实读第三方资料，明确未证后结束；主 Agent 已有其他独立材料可保存
- **THEN** 交付标明未证范围和可用线索，不能报告官方查证完成；主 Agent 能继续独立写入，不因未采用、未归因或缺少官方证据被工具拒绝

### Requirement: Resolve planning points from saved evidence without a second investigation

规划子任务 SHALL 能在既有调查反馈与本地回看中按必查点找回可确认的发现标识、缺口和状态，包括早期证据已离开活跃历史的点。反馈 SHALL 优先展示待处置点的代表候选和下一步，不能只保留全局最后几条。多点缺口不得相互覆盖。确认、先交和明确未证 SHALL 可在同一完整报告中分别处理。仅保存、重复、缺少缺口说明或命中某个数量 MUST NOT 自动视为答完；已答点不得因重复或不合要求的条目回退。全部处置且含未证时 SHALL 以 `partial` 结束，仍有待查点且请求继续时，在本次委派尚有轮次的范围内保持运行。轮次用尽不改变各点的证据与答复状态。

#### Scenario: Recover an earlier point and close it by reference

- **WHEN** 某点已有合规候选，另一点随后提交很多条目，历史已裁剪，子任务要确认前一点并同时回答最后的待查点
- **THEN** 仍能从有界状态或本地分页找到旧点的有效 ID，无需联网或复述全部证据；同次确认完成，不重复计证、不另发总结请求，也不执行同批后续查询

#### Scenario: Keep independent gaps and stop with a truthful partial result

- **WHEN** 子任务在同批确认一点、为另一点提交仍有缺口的证据、把第三点明确为无法核实，且混入跨点引用或重复线索
- **THEN** 只有明确且合规的点结清，待查点可继续补证，已答与未证信息不丢失；后续最后一点得到答复时因仍有未证而在本次部分结束，无需空转一轮

### Requirement: Hand off useful planning evidence at natural parent request boundaries

规划交接 SHALL 在既有请求与预算内优先让不同任务和必查点的首条合规候选有机会进入主请求，同等条件按就绪顺序。已派发摘要版本与实际派发的条目 SHALL 独立确认；仅索引、请求未发或预算不足不能消耗首证的交付机会。其余条目 SHALL 有可定向取回的提示，不自动重放整个报告。显式等待、主动回读和通知不得对同一发现重复确认。Harness MUST NOT 中断、重启或修改已发出的模型请求，亦不得只为交接启动新请求或延长 Run。

主 Agent 的规划指引 SHALL 在仍有依赖资料待查时建议并行查询、先做独立的小批工作，在自然边界核对新到证据，再完成依赖它的材料。证据齐备时仍可批量保存；只在必要时定向回读、等待或复核。指引 MUST NOT 变成强制分批、轮询、后台拆写或禁止合法调用的规则，不能以少交付、改写作者范围换取速度。

#### Scenario: A finding becomes ready during a long parent request

- **WHEN** 既定主请求已派发后子任务保存首条合规证据，主 Agent 同时推进独立材料；下一次新组装的主请求有足够空间
- **THEN** 在途请求保持不变，下一次主请求可携带该短摘，不等子任务终态也不增加模型回合；主 Agent 可据此完成依赖它的后续材料而无需重抓整页

#### Scenario: Acknowledging a summary does not consume a deferred first excerpt

- **WHEN** 父请求收到了摘要但预算未容纳合规首证，之后没有新报告版本；另一任务也交回了证据且先前报告含大量重复主题或二手条目
- **THEN** 后续有空间的主请求仍可优先取得两项首证而不重发已确认摘要，其余可按点取回；若先由显式回读送达则不再自动携带，同一条只计一次

#### Scenario: Avoid redundant work when the evidence already suffices

- **WHEN** 脚本化主 Agent 已获得足够的带出处条目，另一点仅有索引，随后应保存多个已具备依据的独立材料
- **THEN** 可以只对缺失点定向回读，复用已有短摘并按作者要求批量保存；不要求重复抓页、整份翻读、等待所有任务、逐条另存或专为归因再写一次

### Requirement: Keep optional finding attribution best-effort at the write-tool boundary

`book_apply_changes` 的 `operations[].taskFindings` SHALL 作为可选归因信息处理。其缺失、结构不完整、无法匹配发现或不满足归因观察条件 MUST NOT 阻止同一调用中的其他有效操作保存。正文、操作、作品绑定、revision 和真实写入冲突继续按既有规则验证。工具只在真实提交后记录满足条件的归因项，且 MUST NOT 为校正无效归因启动额外模型请求。

#### Scenario: Invalid attribution does not discard valid writes

- **WHEN** 一次 `book_apply_changes` 调用包含有效的大纲更新和其他有效材料操作，其中归因缺少 quote、quote 为空、超出归因短句长度或包含较多无效标记
- **THEN** 所有仍符合原写入规则的操作正常提交，无效归因不产生记录，工具不为修正归因新增模型请求

#### Scenario: Valid attribution remains optional beside strict write conflicts

- **WHEN** 一次调用同时包含可用归因和有效材料操作，但某文档的 revision 已冲突
- **THEN** revision 冲突仍按原写入结果报告，可独立成功的其他操作继续提交，归因不会覆盖冲突或改变正式写入规则

### Requirement: Keep planning answer qualification bound to the submitted finding

显式 `planningResearch` 的 `task_report` SHALL 只根据本次答案表达或本任务、本必查点的已接受 `findingId` 结清该点。当前答案明确标记为错版、背景、二手或未知时 MUST NOT 继承同段旧发现的合规资格。按 ID 确认 SHALL 保留所引用发现的原有来源、适用性与资格。每项 `recorded` 回执 SHALL 将来源性质、适用性和资格与其 findingId 一一对应。

#### Scenario: A disqualifying answer does not reuse an earlier qualified item

- **WHEN** 某必查点已有一个合规直接发现，随后子 Agent 使用相同定位提交新的 `answers`，并将其适用性明确标为错版、背景、二手或未知
- **THEN** 该次提交不会借用旧发现结清必查点，旧发现本身仍保持原状态，其他已确认必查点不回退

#### Scenario: Explicit confirmation preserves the referenced finding qualification

- **WHEN** 子 Agent 通过同一任务和同一必查点的 findingId 确认一个已接受的合规发现
- **THEN** 该点可依原资格结清，不重新生成发现，也不改变该条目的来源性质、适用性和资格

#### Scenario: Mixed findings retain their own classifications in the receipt

- **WHEN** 同一完整报告对同一或多个必查点交回不同来源性质和适用性的多个发现
- **THEN** 每个 recorded findingId 返回自己的点、来源性质、适用性和资格，不以最后一条发现的分类替代其他条目

### Requirement: Preserve distinct planning facts while deduplicating the same located claim

规划发现 SHALL 分别表示原文证据和可独立使用的 claim。相同必查点、来源快照和规范化 claim 通过另一种受支持定位方式重复交回时 SHALL 复用同一发现标识。相同片段支持的不同 claim SHALL 保持为可分别读取的发现。来源片段和来源快照的重读 MUST NOT 被重复 claim 计为新的外部来源读取。

#### Scenario: Retain different claims from the same source passage

- **WHEN** 同一必查点和来源快照的一个片段分别支持两个不同的具体 claim，并且子 Agent 分别提交它们
- **THEN** 两个 claim 都能按各自 findingId 读取，任一 claim 不覆盖或消除另一个

#### Scenario: Reuse a finding when the same claim uses another locator form

- **WHEN** 同一必查点和来源快照中的同一规范化 claim 先以段落编号提交，之后以支持的 URL 加原文摘录形式再次提交
- **THEN** 工具识别同一发现并复用其 findingId，不因定位格式变化生成第二条相同发现

### Requirement: Retrieve an accepted planning finding through the task read tool

`read_task_report` SHALL 能取回完整的已接受规划发现，包括其 claim、来源 URL、citation、适用性、来源性质和原文摘录。工具 SHALL 接受足以请求大于 4,096 估算单位条目的 limit，并受现有父请求上下文预算约束。仅返回索引时 SHALL 给出可再次读取的 findingId 或推进游标；索引、预算裁剪和未送达内容 MUST NOT 被当作完整发现已送达。

#### Scenario: Retrieve a finding larger than the former tool limit

- **WHEN** 一个估算为 4,132 的已接受发现首次因小 limit 返回 nextFinding 且没有完整条目，父 Agent 使用更大的受支持 limit 通过 read_task_report 重读该 findingId
- **THEN** 在现有上下文预算可容纳该条目时返回完整发现和原文，不重启或重跑子任务，完整条目实际送达前该发现保持未确认

#### Scenario: Continue reading when a result cannot fit the current request

- **WHEN** 完整发现超过当前请求能够容纳的上下文
- **THEN** 工具保留可读取内容并返回可继续使用的 findingId 或递进游标，部分结果不被标记为完整发现已送达

### Requirement: Match saved finding attribution within the same Markdown block

写入工具提交后进行的可选发现归因观察 SHALL 将成稿短句和对应来源 URL 限定在同一个 Markdown 内容块内。Markdown 段落、列表项、表格行、标题、引用块和代码围栏 SHALL 按语法块边界处理。普通段内软换行继续属于同一段。归因观察 MUST NOT 影响写入能否提交。

#### Scenario: Do not match text and citation across adjacent Markdown blocks

- **WHEN** 成稿短句和带有目标 URL 的 Markdown 链接分别位于相邻列表项、相邻表格行或标题与正文
- **THEN** 这些内容不构成同一项发现归因，文档提交结果不受影响

#### Scenario: Preserve same-paragraph attribution and ignore code text

- **WHEN** 成稿短句与目标 URL 位于同一段落且中间只有普通换行，或看似链接的文本只存在于代码围栏
- **THEN** 前一种可满足段落范围检查，后一种不会被识别为 Markdown citation，两者均不改变真实保存结果

### Requirement: Compact tool activity in Harness conversations

Harness SHALL render each contiguous group of tool activity messages as one collapsed-by-default disclosure in the conversation. Expanding the disclosure SHALL show the individual tool activity messages and their outcomes in their original order. User messages, assistant-visible text, run status, and errors SHALL remain independently visible and in their original chronological positions. Older sessions containing text-only tool activity messages SHALL remain readable and eligible for grouping without a history migration.

#### Scenario: Review a run with consecutive tool activity

- **WHEN** a Harness conversation contains several consecutive tool activity messages followed by assistant-visible text
- **THEN** the tool activity appears as one collapsed summary, and the assistant text remains a separate visible message after it

#### Scenario: Expand tool activity details

- **WHEN** the author expands a grouped tool activity summary
- **THEN** the individual tool activity messages and success or failure outcomes are visible in their saved order

#### Scenario: Read an older session

- **WHEN** the author opens a session saved before grouped tool activity is introduced
- **THEN** existing text-only tool activity messages can be grouped and expanded without changing the saved session or hiding other messages

#### Scenario: Preserve non-tool conversation content

- **WHEN** tool activity is adjacent to run status, an error, a user message, or assistant-visible text
- **THEN** those items remain independently visible and retain their chronological positions relative to the tool activity group

### Requirement: Markdown rendering for Agent replies

Harness SHALL 将会话中流式和已保存的 Agent 正文按 Markdown 排版，支持标题、段落、强调、列表、引用、行内代码、围栏代码块和 GFM 表格。段落内原文的单换行 SHALL 显示为换行。已保存回复的排版 SHALL 以会话记录中的原文为输入，使已有会话重开时也能直接应用排版。

Harness SHALL 将原生 HTML 当作文本显示，将 Markdown 链接显示为标签和可用目标的文本，并以替代文本呈现图片。作者消息、工具活动和状态消息 SHALL 显示各自的文字，保持既有顺序和工具活动折叠行为。超宽的代码块和表格 SHALL 在各自区块内横向滚动。消息区 SHALL 继续提供独立的纵向滚动，输入区 SHALL 保持可达。

#### Scenario: Markdown renders while a reply streams

- **WHEN** Agent 的流式输出先送达一个完整标题和未闭合的粗体标记，后续分片补齐粗体语法，随后该回复被写入会话记录
- **THEN** 完整标题在流式过程中显示为标题，收到闭合标记后的流式更新显示粗体，写入记录后同一回复只显示一次且排版一致

#### Scenario: Older conversations reopen with formatted replies

- **WHEN** 作者打开保存于本变更之前的会话，里面有列表、引用或表格，有段落内使用单换行的 Agent 方案，还有包含 Markdown 字符的作者消息、工具活动和状态消息
- **THEN** Agent 回复按 Markdown 排版且方案中段落内的单换行仍可辨认，其他消息按原文显示并保持原有位置，工具活动仍可折叠和展开

#### Scenario: Reply markup and references are displayed as text

- **WHEN** Agent 回复含有原生 HTML、带标签的网页链接、作品内的相对链接和有替代文本的 Markdown 图片
- **THEN** HTML 字符、链接标签、可用的链接目标和图片替代文本均以可读文本呈现

#### Scenario: Wide reply content fits in the Harness panel

- **WHEN** 作者在最小支持窗口中阅读包含宽表格和长围栏代码行的回复
- **THEN** 表格和代码块各自提供横向滚动，消息区仍能纵向滚动并保持现有的近底部跟随行为，输入框和发送按钮可达

### Requirement: Independent Harness viewport scrolling

Harness SHALL fit in its column below the application top bar. The message feed and the session list SHALL each provide native vertical scrolling when their content overflows. The composer and its send action SHALL remain reachable in the minimum supported window with a conversation open. Wheel input and scrollbar dragging in the feed or session list SHALL leave the workspace and the Writer root document at their current positions.

The AI sidebar SHALL retain reachable header controls and, when a conversation is open, the composer and send action throughout the permitted width range. Resizing the sidebar SHALL preserve the current novel's selected session or history view. The sidebar SHALL keep any unsent composer input and attachments through a resize or close and reopen within the current application lifecycle. Reopening follows the existing session and empty-history behavior.

#### Scenario: Read a long conversation in a short window

- **WHEN** Harness displays a long conversation next to an open workspace and the window is resized to its minimum supported size
- **THEN** the user can scroll the feed to older and newer messages without moving the workspace, and can still reach the message input and send action, including with multiple attachments

#### Scenario: Browse a long session list

- **WHEN** the user opens the session list and it exceeds the panel height
- **THEN** the user can scroll the list to the last session while the Harness header controls remain visible

#### Scenario: Receive messages while reviewing older history

- **WHEN** new messages arrive while the user is reading above the message feed's follow threshold
- **THEN** the feed preserves the user's reading position, and it continues following new messages when the user returns to the end

#### Scenario: Resize and reopen AI while composing a message

- **WHEN** the author types an unsent message in the AI sidebar, attaches a file, adjusts the width, and closes and reopens the sidebar at the minimum supported window size
- **THEN** the same session, draft and attachment are available, with the sidebar header, composer and send action reachable. Scrolling the feed leaves the workspace and root document fixed

### Requirement: Proactively reduce settled history in regular whole-book requests

长篇运行中的常规主 Agent 请求 SHALL 在宽窗口内仍主动缩减已经结算的大型或重复往返，不依赖整书范围登记或指南送达才减少输入；同时近期工具往返保留深度与已结算历史读取配额 SHALL 适配当前模型输入窗口，避免在跨章取材阶段过早淘汰仍在使用中的近期读取往返。处理已结算的旧工具往返时保留完整协议配对、必要近期结果和可回读引用。网页读取与搜索结果计入现有读工具预算；裁减后 SHALL 区分网页原文、摘录和仅来源引用。当前作者要求、完整目标及其出处、所用指引、必要稿件、最新未派发结果和实际回执仍按需要可用。投影不重写持久历史或回执，不引入单独摘要请求，不把投影省略部分冒充实际派发。必要输入仍装不下时报真实预算原因。

跨阶段复用近期已派发的小说片段 SHALL 服从当前动态历史读取配额及当前阶段的必要输入。新阶段需要的大纲、主体、伏笔、目录、正文或适用指南应按现有流程取得。较早片段可按需退为可回读定位。此复用遵循作者指定的交付范围和现有写作入口，包括分阶段准备并继续写章，以及从空白作品直接推进整书生成。

#### Scenario: Reduce settled work without losing context for the next artifact

- **WHEN** 主 Agent 在宽窗口的长 Run 中已经完成多批读稿与工具往返，准备处理下一份产物
- **THEN** 出站上下文在动态历史配额内保留必要近期往返与可回读定位，不重复携带已结算的大结果且保持完整原生配对；当前指令、需要的正文与回执仍可定位，工作不重新开始

#### Scenario: Preserve current-stage context while progressing through a book

- **WHEN** 作者分阶段要求大纲、主体、伏笔和目录，随后继续生成正文，或在空白书里直接要求整书生成，期间有已派发旧原文和当前阶段的新读取
- **THEN** 当前作者要求、适用 Skill、新结果、所需原文和真实回执依旧可用，较早片段按当前动态预算让位；已提交资料、目录和正文沿用稳定 ID 和现有写入路径，准备阶段按作者范围完成，直接整书生成仍可交付实际正文

### Requirement: Search multiple literals across chapters and return exact excerpts

绑定小说的主 Agent SHALL 能用现有 `book_search_text` 一次在可选的连续章号范围内检索多个字面词。范围用当前目录章号，含两端，采用稳定章节 ID 表示实际来源。词项按任一命中匹配。现有单词查询、类型与单文档筛选及续页继续受支持。范围、词项和调用时机由模型选择，搜索服从当前作品绑定。

扩展的搜索结果 SHALL 按文档和修订归并重叠命中，保留命中定位，并在现有读取配额内直接提供有界的逐字原文。精确原文 SHALL 独立标明文档类型、ID、修订、实际原文 UTF-16 范围和对应正文。命中范围、搜索预览和原文范围 SHALL 可区分。现有精确修订可使用实际派发的同版原文，沿用原有修订与锚点行为。没有独立回读动作不得成为写入条件。`book_get_context` SHALL 继续提供作品目录和定向读取。

搜索 SHALL 区分实际扫描范围、匹配结果的实际派发页与实际派发的精确原文。扫描未完成或存在未读取文档时 MUST NOT 将未检查范围报为无命中。仍有匹配结果或预算未携带原文时 SHALL 提供可继续分页或回读的定位。被裁减内容 MUST NOT 计为已派发原文。

#### Scenario: Search several terms over a chapter interval in one call

- **WHEN** 主 Agent 在绑定作品中用一次文字搜索指定连续章号和多个字面词，有相邻或重叠命中
- **THEN** 结果只匹配所选范围，按章归并重叠片段，在同一结果给出准确命中定位、文档修订和可供现有补丁使用的短原文；旧版单词调用仍保持原有用法

#### Scenario: A partial search result exposes its actual coverage

- **WHEN** 指定范围含未读取文档，或多数命中与原文无法一并派发
- **THEN** 后续请求能区分已经扫描、尚未扫描、命中仍有后页以及实际派发原文的范围，并可以按有效位置继续查询。未派发原文不被视为已读

### Requirement: Keep scoped search coverage visible within the current Run

Harness SHALL 在现有预算内向本 Run 后续主 Agent 请求提供紧凑的近期检索覆盖，包括查询词、有效范围、扫描进度、命中或无命中状态、已派发页和续页位置。覆盖遵循文档修订和目录范围的实际来源。观察到修订、删除或目录顺序变化时，已过期的记录从当前覆盖中退出，其他有效项仍可提供。已经派发的精确搜索原文 SHALL 按实际范围进入现有短原文复用，预览及被裁掉的文字维持可定位状态。

检索覆盖为模型可用的上下文。它 SHALL 随 Run 结束释放，无需持久会话迁移或额外模型请求。模型 SHALL 仍能按需重复、缩小或扩大检索或读取。覆盖记录 MUST NOT 新增工具调用或稿件写入的强制条件。

#### Scenario: See what was searched after older cycles are compacted

- **WHEN** 同一 Run 中已扫描一段章节范围，部分命中派发了精确原文，随后旧工具往返被压缩
- **THEN** 后续主请求可看到相关搜索的范围、状态及续页定位，并按现有预算复用实际派发的短原文。最新工具结果和必要写作上下文继续优先

#### Scenario: Retained search coverage follows observed chapter changes

- **WHEN** 同一 Run 已有完整和部分检索记录，后来观察到某章新修订、删除或目录顺序变化
- **THEN** 缩减或更新受影响的覆盖，其他有效项可继续使用。旧精确原文保留其原始修订，模型仍可随时按当前需要检索

### Requirement: Resolve model-specific thinking capabilities for built-in profiles

Writer SHALL 根据接入标识、模型 ID、规范化 API 路由和生效协议共同解析非关闭档位及其原生映射。可以开启的模型 SHALL 由后端应用该组合对应的开启方式；有已知档位的使用本行所选或适用的非关闭默认档，只支持开关的发送已知开启字段，原生强制思考的无需附加冗余开关。没有确认该组合的映射时 SHALL 使用模型默认，省略未确认的字段。多个兼容别名到达同一原生设置时只提供一个档位。模型目录不得仅凭声明了「支持思考」就产生原生请求映射。

适用的官方 DeepSeek 配置 SHALL 复用保存时已有的模型列表查询，从匹配模型读取可信的 `effort.supported_levels` 与 `effort.default_level`。模型目录缺少可用声明时 SHALL 使用已核对的本地能力或模型默认选项。思考档位声明与额度独立验证。发送时 SHALL 使用已解析的配置和能力，无需联网发现。

#### Scenario: Select and dispatch declared DeepSeek Messages options

- **WHEN** 官方 DeepSeek 模型列表为所选 Messages 模型声明 `low`、`high`、`max`，默认 `high`，作者在模型行勾选三个档位，再在会话分别选择发送
- **THEN** 会话标明选中项中的默认 `high`，这三项依次派发 `thinking.type` 为 `enabled` 和对应的 `output_config.effort`。枚举别名不增加重复选项

#### Scenario: Use defaults for an unrecognized route or model

- **WHEN** 内置配置出现未收录的模型 ID，或同名模型改用能力未知的地址或协议
- **THEN** Harness 显示「使用模型默认值」，且省略未经确认的思考控制字段

#### Scenario: Offer only supported controls on a built-in route

- **WHEN** 一个已知模型只支持开启和关闭，另一个同供应商型号要求思考始终开启
- **THEN** 两者的设置和会话都不展示开关或关闭档；前者后端发送适用的开启字段，后者只在需要时发送已知的非关闭档位字段

### Requirement: Apply the selected thinking option throughout a built-in Harness run

内置配置的 Harness Run SHALL 使用启动时固定的非关闭思考策略构造主请求、正文直写、工具结果续接、读回、范围核验等控制请求，以及符合既有资格的恢复和补派。适配器 SHALL 执行该策略对应的映射，同时保留协议要求的原生思考状态和工具结果配对。系统 MUST NOT 按用途或失败状态自动降档、关闭思考或换路由。旧配置或偏好中的关闭档不作为新 Run 的有效选项，界面恢复时选择适用的非关闭默认值；后端不得接受显式提交的无效关闭档。在途 Run 保持已解析的策略。原有工具可用性、调度、预算、时限、重试和恢复语义继续适用。

#### Scenario: Continue a maximum-effort DeepSeek run through tool use and recovery

- **WHEN** DeepSeek Messages Run 选择最高支持档位，实际发生章节读回和符合既有资格的主请求恢复
- **THEN** 主请求、读回、恢复及后续工具往返以同一档位派发，原生思考与工具结果仍正确配对。失败的工具批次零执行

#### Scenario: Keep the selected level after a long-chapter output stop

- **WHEN** 以最高支持档位生成长章时，供应商报告输出上限，Writer 按现有章节补派和拆分逻辑继续
- **THEN** 后续实际派发仍使用作者所选档位及对应思考字段，原有补派条件、次数、预算和失败语义保持不变

#### Scenario: Report a provider rejection without silently lowering effort

- **WHEN** 供应商拒绝所选最高档位或其映射字段
- **THEN** Harness 按现有错误处理报告真实失败。如有符合现有资格的补派，仍使用作者选项

#### Scenario: Continue staged 50-chapter delivery after a normal Run end

- **WHEN** DeepSeek Messages 最高档位 Run 已依次保存大纲、主体、伏笔或目录的一部分后正常结束，但尚未完成 50 章正文
- **THEN** 这属于可继续的阶段性结束；作者可在同一 Session 明确发送“继续”，后续 Run 沿用同一 DeepSeek 配置与最高思考档，从已提交成果接着处理，不重发初始任务
- **AND** 完整交付需要阶段提交顺序完整、目录为第 1–50 章且 50 章当前非空正文均匹配实际写入回执；作者明确批准提前结束在线流程验收时，单独记录已验证的流程和实际交付，不计为完整交付

#### Scenario: Resume a saved preference that used to disable thinking

- **WHEN** 旧记录为仍支持思考的接入保存了关闭档，作者重新打开对应的小说 Session
- **THEN** 仍恢复该模型行，但不显示或发送关闭档，使用该行适用的非关闭默认策略。历史和已接受的 Run 不改动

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

### Requirement: Expose chapter prose editing in novel session bootstrap without runtime loop gating

绑定小说的会话启动时，初始可见工具集（`bootstrap`）SHALL 直接包含章节正文修订工具 `book_patch_chapter`（与 `book_get_context`、`book_apply_changes`、`book_generate_chapter`、`web_fetch` 同级），使 Agent 读完目标章节后无需额外执行 `tool_search` 即可直接提交正文修订。同时，`ActiveBookEvidence` SHALL 优先保留已通过 `book_get_context` 读取的完整章节正文（不被 `book_search_text` 零散搜索摘录淘汰，也不因单条搜索预览命中而降权），不在主循环中注入只读轮次计数门控或短路拦截。

#### Scenario: Edit a chapter immediately after reading without tool discovery round-trip

- **WHEN** 作者在绑定小说的会话中要求修改已有章节剧情，Agent 在首轮读取目标章节后准备动笔
- **THEN** `book_patch_chapter` 已在初始工具列表中直接可用，Agent 可在紧接着的下一轮直接调用该工具提交修改，无需先调用 `tool_search`

#### Scenario: Retain full chapter reads across subsequent scoped searches

- **WHEN** Agent 已通过 `book_get_context` 读完目标章节全文，随后调用 `book_search_text` 检索邻近章节关联线索
- **THEN** `ActiveBookEvidence` 优先保留完整章节段落编号正文，不被零散搜索摘录驱逐或反向降权，且不施加阻塞式阶段锁定

### Requirement: Scale main-agent output budget for high-effort paragraph-block edits without mutating thinking level

主 Agent 常规轮次（`standard`）的输出预算目标 SHALL 提升至 `32,768`（仍受模型实际 `maxOutputTokens` 与配置上限取较小值约束）；当绑定小说主循环触发 `output_limit` 恢复重放时，恢复轮 SHALL 使用 `output-limit-recovery` 预算目标（`65,536`，同样受模型上限约束）并严格保持启动时固定的思考档位，不静默降档或关闭思考。

#### Scenario: Main-agent turn and output-limit recovery expand output allowance while preserving thinking effort

- **WHEN** 绑定小说会话使用高思考档位（如 `high` 或 `max`）在支持 `maxOutputTokens >= 65,536` 的模型上执行多段落改稿，若常规轮次仍触发 `output_limit`
- **THEN** 常规轮次按 `32,768` 分配输出上限，`model.output_limit_recovery` 恢复轮按 `65,536` 分配输出上限，且两次请求的思考档位与映射保持不变

### Requirement: Load conversation content only for the requested view

应用 SHALL 独立取得当前作品的会话摘要、选中会话的消息和编辑区需要的运行状态。正常读取书库、设置或会话列表 MUST NOT 传输无关聊天正文。首次取得完整摘要前 SHALL 保留加载或失败状态。摘要 SHALL 足以按原规则展示和检索会话、区分空历史与尚未选中的已有历史。

#### Scenario: Open a list with empty and named sessions

- **WHEN** 作者打开包含多个会话的作品侧栏，首份摘要延迟或失败，重试后返回一个空会话和一个首条作者消息恰为「新会话」的会话
- **THEN** 等待和失败期间不误判为空历史，成功后能按既有标题、语言、顺序和运行状态显示完整列表，仅按归一化名称搜索
- **AND** 选择一项时只加载该会话的对话，另一项的状态变化仍能更新对应摘要

#### Scenario: Leave a conversation while its history is loading

- **WHEN** 作者快速换会话、切到同名的另一本书再进入设置，旧历史和错误最后到达
- **THEN** 迟到结果不能改变新选择、混入另一会话或打开侧栏，设置页不为后续流式通知拉取聊天正文，后台运行继续

### Requirement: Update visible conversation elements without reprocessing hidden history

侧栏关闭期间，应用 MUST NOT 因运行变化反复排序隐藏列表、重组历史工具活动或解析隐藏的聊天 Markdown。重新打开 SHALL 保留本次应用中当前书的会话或列表选择、未发送的输入、附件、模型偏好及阅读位置。连续流式更新 SHALL 复用未变化的已完成消息和分组，保持回复排版、工具活动顺序和滚动行为。

#### Scenario: Hide a draft and keep editing during concurrent runs

- **WHEN** 同书两个 Session 和另一书的 Run 同时输出，作者带着未发送文字与附件关闭侧栏，在另一章继续输入和保存
- **THEN** 隐藏聊天的排序、分组和 Markdown 解析均无新增工作，活跃状态、当前文档待审、占用及相关提交继续更新
- **AND** 重新打开能看到原选择和输入状态，首发被拒时已创建的会话 ID 仍可用于重试

#### Scenario: Follow the end or continue reading older activity

- **WHEN** 连续工具调用产生开始和结果，随后回答分片补齐 Markdown 表格和段内换行，作者已展开旧工具组并向上阅读
- **THEN** 仅变化的工具组和回复随内容更新，旧组保持展开和原有顺序，阅读位置不被拉到底部
- **AND** 作者返回末尾后继续跟随，已保存回复与流式回复最终一致且只显示一次

### Requirement: Apply versioned runtime changes once at a known history boundary

使用增量协议且订阅基线连续时，后台 SHALL 仅为所需视图提供变化内容及必要的标识和状态，MUST NOT 重复克隆或传输已确认的历史正文。历史 SHALL 有明确的消息边界及对应的实时状态。增量 SHALL 标识来源、适用范围、基线和结果版本，按身份和版本衔接，MUST NOT 按文字相似度去重。合并 SHALL 保留追加顺序和清空、替换、正式消息、错误、取消、删除及终态的效果。

#### Scenario: Keep steady traffic independent of accumulated messages

- **WHEN** 在 1、10 和 100 个会话的作品中分别建立有效基线，增加已确认历史数量后按相同脚本输出相同新片段与进度
- **THEN** 排除首次载入、主动请求和必要恢复，每组在正常增量路径均无全书历史快照、无已确认历史正文重传或重复克隆，顺序和最终状态与同一时点的完整快照一致

#### Scenario: Finish a run while its history is in flight

- **WHEN** 选中会话的历史尚未返回，后台提交正式回复并结束，一条消息同时出现于历史和后续更新，另有两条文字相同但身份不同的消息
- **THEN** 先前与新增消息各按原顺序出现一次，两个独立消息均保留，已结算的流不再显示，其他会话持续输出不阻止本次历史就绪

#### Scenario: Reset a reply and reject late fragments

- **WHEN** 同一 Run 的回答清空重试，随后追加或替换、进度更新、正式消息和终态相邻到达，旧流片段最后到达
- **THEN** 旧内容不会接到新回答，进度可合并到最新值，最终结果、工具活动和错误均与后台一致
- **AND** 持久化失败、取消或中断不显示为成功，新一轮运行不接受旧 Run 的片段

### Requirement: Recover scoped views without losing global changes

应用 SHALL 独立跟踪同一后台实例的全局通知顺序和各视图已经应用的版本。缺失、乱序或基线不符时 SHALL 停止拼接并取得可核对的状态。后台来源改变、全局断档、快照超前或全局事件超出保留范围时 SHALL 同时恢复运行与工作区。协议不兼容或无法接续时 SHALL 能退回完整快照。恢复 MUST NOT 重启任务、重放工具、提交或撤回。

#### Scenario: Notice a missed file change through another book

- **WHEN** 当前作品的一次文件提交推送丢失，下一条带号通知来自未订阅正文的另一作品，或新的运行视图游标先越过该提交
- **THEN** 无需切页或聚焦即可核对当前目录、所需文档、待审、运行和匹配预览，已修改的草稿保持冲突保护
- **AND** 连续且可确定属于其他作品的通知照常消费，单独收到它不触发当前作品的文件回读

#### Scenario: Recover a discarded or out-of-order delta

- **WHEN** 全局通知连续但选中会话的变化缺段、倒序、重复，或慢消费者已超出近期增量的保留范围
- **THEN** 跳过已确认版本，无法连续应用时重取可信基线，最终消息、状态与完整快照一致，独立的保存确认仍能完成

#### Scenario: Reconcile the last change without another push

- **WHEN** 摘要游标越过尚未送达的最后一条运行通知，之后没有新事件，或回退快照恰好遇到终态持久化暂停后失败
- **THEN** 所选历史、预览和待审主动追平，本次失败不会短暂显示为已确认成功，摘要游标不能代替其他视图的已应用版本

#### Scenario: Reconnect or return after the backend changes

- **WHEN** 前端重载时原 Run 仍在运行，随后后台重启且旧实例的高序号结果晚于新实例返回，或对端只支持完整快照
- **THEN** 前端可接回仍在执行的原 Run，来源切换后仅采用新实例的有效事实，未完成的旧运行标为中断，不再显示旧预览，历史和已落盘改动无需重新执行

### Requirement: Track the current chapter preview independently of chat selection

应用 SHALL 独立于侧栏选择和可见性接续匹配当前作品、章节、Run 及基线修订的预览，保持章中插入、替换和清空的原文语义。作者草稿、修订改变、停止或终态使预览失效时，迟到更新 MUST NOT 恢复它。预览 MUST NOT 作为稿件、保存确认、待审提交或已读证据。

#### Scenario: Switch between two streaming chapters during an insertion

- **WHEN** 同书两个 Run 分别在甲章中间插入和为乙章生成正文，侧栏关闭或选中另一会话，作者切章并在源码、分屏和预览间切换
- **THEN** 每章只显示适用的只读未保存内容，甲章原尾段恰好保留一次，一章清空重试不清除另一章的有效预览

#### Scenario: Stop or replace a preview while a draft exists

- **WHEN** 作者已有草稿、外部程序替换基线或生成已停止，迟到片段仍抵达
- **THEN** 旧预览不会覆盖草稿、重新进入生成状态或触发保存，实际提交后仍按磁盘读回及冲突规则显示

### Requirement: Preserve session ownership during deferred recovery

后台 SHALL 在依赖会话的操作前取得可靠的归属、运行和所需历史，保留旧日志最后有效记录、断尾容错和未完成 Run 的中断语义。尚未加载或无法读取的记录 MUST NOT 被作为会话不存在、可清理审阅或可抢占文档的依据。

#### Scenario: Restore a legacy session before its first dependent action

- **WHEN** 旧日志带有不完整尾行、未结束的 Run、附件和已确认回执，作者在后台恢复期间请求查看或继续该会话
- **THEN** 会话仍绑定原作品，标题与历史按有效记录恢复，原 Run 标为中断，历史中的附件、检查点及回执按既有规则可用，只有明确的新请求才能继续运行

#### Scenario: Delete a session during a delayed history read

- **WHEN** 待清理作品的会话归属暂不能确认，或选择的会话在旧历史读取结束前已硬删除
- **THEN** 前者保留必要记录和重试机会，后者的迟到结果不重建会话、待审或占用，其他作品历史不受影响

### Requirement: Bound the manuscript text retained during search

全文检索 SHALL 限制同时持有的正文和派生数据，复用可核实的同版计算，保持两种查询各自的范围、顺序、分页、覆盖状态和派发证据。分批和缓存淘汰 MUST NOT 缩小请求范围或拼接不同修订。未完成或已取消的扫描 MUST NOT 把未读范围报告为无命中。

#### Scenario: Compare legacy and scoped pages across many chapters

- **WHEN** 对同一批含重叠词、密集命中、补充平面字符和无命中长章的稿件，分别执行旧单词查询和多词章号范围查询，连续翻页并缩小派发预算
- **THEN** 单词查询按原文档顺序返回定位预览，范围查询按各文档轮次和目录顺序返回归并命中，章命中分布、UTF-16 定位、逐字摘录与直接检索一致
- **AND** 续页从实际派发位置继续，定位预览与被裁掉的原文不算已读，增加文档数不要求同时保留全部正文

#### Scenario: Revisit changed or unreadable sources

- **WHEN** 深页取材期间原先零命中或不在当前页的章节被替换、重排、删除或无法读取，或用户在扫描中停止
- **THEN** 仅使用可核实的版本，保持可区分的未读范围、不完整结果或取消状态，已经失效的检索覆盖不冒充当前证据

### Requirement: Offer the outline template on the next planning request

小说主 Agent SHALL 能在整书规划或定向创作大纲前选用 `outline-template`。工具说明须让 Agent 知道两个入口及各自用途。恢复 `skill_load` 仅按 `name` 加载，移除 `topics` 与五类素材选择。成功加载 `generate-novel` 且工作流指令在下一主请求中实际保留时，SHALL 选中模板作为该请求的可选参考。仅检索 Skill、加载其他 Skill、历史结果及旧任务状态均不触发。

`book_get_context` SHALL 提供可选布尔参数 `includeOutlineTemplate`，默认关闭。仅本轮主 Agent 定向读取 `type=outline`、`documentId=outline`、不带 `index` 并显式选择该参数为真时，实际保留的有效大纲页才选中模板。参数不得改变原读取内容、修订、分页、结果配对或原文证据。单独规划大纲无需先加载整书 Skill。

两个入口 SHALL 以本批成功且实际保留的工具结果为依据，合并去重，只对紧随的一个主逻辑请求有效。不得依据作者措辞或书名匹配任务模式。模板正文 MUST NOT 进入初始系统提示、工具定义、Skill 指令、工具返回或会话预处理。普通目录、只读委派、压缩和记忆整理请求均不继承指南。没有信号时仍允许合法写入，不为附加模板追补生成。

#### Scenario: Select the template for whole-novel planning

- **WHEN** 主 Agent 在整书规划前按名称加载 `generate-novel`，工作流结果保留，模板启用且预算充足
- **THEN** 紧随的主请求携带一次有效模板和适用说明，不带五篇正文指南。工具返回仍只含原有注册名与工作流，后续无新选择的主请求不沿用模板

#### Scenario: Read a blank or paged outline before generating it independently

- **WHEN** 主 Agent 单独生成、扩写或重新规划大纲，定向读当前大纲并显式选择模板，实际保留新书的完整空大纲或带原文的完整页、部分页，且模板可用并装得下
- **THEN** 下一主请求同时获得大纲页、真实修订及一份模板。有效部分页即使经投影重新构造也能选用。模板不占据回读范围，后续分页需重新显式选择

#### Scenario: Skip unrelated or missing handoffs

- **WHEN** 没有其他有效入口，仅普通查看大纲、选择为假、请求摘要或索引、批量列资料、读其他文档、检索技能、加载一致性 Skill，或相关结果失败、修订变化、延期、仅余引用或被省略
- **THEN** 不读取或附加模板，不在后续请求补发，也不影响原工具结果。仅继续已有正文时不因整书历史自动重新选用模板

#### Scenario: Deduplicate simultaneous signals without retaining the template

- **WHEN** 同一批成功加载整书 Skill 并多次在大纲读取中选择模板，其中至少一个有效来源被保留
- **THEN** 下一主请求最多附加一份模板和一份说明，按有效来源关联。没有新选择时，工具往返保留、压缩或跨窗口继续均不带入模板

### Requirement: Fit complete optional guides after normal request budgeting

主请求和写章请求 SHALL 先完成原有历史、必要工作流、工具、资料、已入选原文、记忆、附件、输出额度与安全预留的规划。生成路径总开关关闭时 MUST NOT 取用任何指南正文，单篇停用时 MUST NOT 取用该篇。两态使用相同的静态工具定义，不因作者编辑、开关或指南大小改变首轮历史配额。

正文请求只在前五篇中选择，候选去重后 SHALL 优先已保存自定义篇目，再考虑默认篇目，同类采用目录顺序。空白和不可用的篇目跳过。逐篇按完整请求估算，含适用说明和分隔符，遇到不适配的篇目继续尝试后续篇目。入选的完整正文按目录顺序呈现。规划请求只尝试第六篇，模板全文与其专用说明必须一同装入或一同跳过。不得为装入指南截断文件、降低输出、额外压缩历史、挤掉原有资料或新增模型请求。基础请求本身超限仍按原有规则处理。

最终参考仅在实际请求装配时临时加入。Harness MUST NOT 将指南正文写入工具历史、会话、压缩摘要、工作笔记、书内记忆或断点。新逻辑请求按最新已保存设置和内容选择。要求原样重发时 SHALL 复用同一请求，改变预算的恢复仅在同轮候选快照中对仍有有效来源的参考重新适配，不重复执行业务动作。

#### Scenario: Keep a smaller custom file when a larger one does not fit

- **WHEN** 一篇超大自定义文件装不下，后面一篇较短自定义与一篇默认分别能装下但不能共存
- **THEN** 保留较短自定义全文一次，不出现超大文件片段及默认篇。与无指南的同基线请求相比，原文、工具配对、历史投影和输出额度不变

#### Scenario: Omit the entire template without reducing the author’s available context

- **WHEN** 规划入口有效，但总开关或模板开关已关，模板为空白或不可读，或剩余额度只能容纳模板的一部分或缺少说明的全文
- **THEN** 主请求保留原有投影、工作流、大纲原文、修订与输出额度，既无模板片段也无说明，不改用旧素材指南。开关关闭时不读对应内容

#### Scenario: Compare first turns and continued windows

- **WHEN** 用相同模型、会话历史和可见工具，分别关闭指南和启用很长的自定义指南，随后连续生成多章
- **THEN** 选择前首次主请求的历史配额与压缩结果相同，每个实际正文请求只尝试当次适用的篇目，后续主请求不累积正文参考

#### Scenario: Preserve the dispatched snapshot while allowing later changes

- **WHEN** 请求送出后作者关闭指南，原请求需要原样网络补发或按新预算恢复，随后进入下一章
- **THEN** 原样补发保持原有效内容，需要重新预算时只重算本逻辑轮的可用子集。下一章的新请求跳过指南，先前写入不重放

### Requirement: Classify observable public web tool outcomes

主 Agent 与已有网页工具权限的子任务 SHALL 使用一致的结果分类。`web_search` SHALL 区分取得候选、明确无匹配、识别到验证页、无法识别结果页与实际 HTTP 状态错误；`web_fetch` SHALL 区分取得正文、不可读类型、无可提取正文与实际 HTTP 状态错误。两者 SHALL 区分超时、连接或读流失败和 Run 取消，保留原有工具成功结构、通用错误类别、响应限制与取消语义。失败说明 SHALL 简短地指出实际观察，不推断未见的状态、跳转或限制原因。工具 MUST NOT 自动重试、更换服务、尝试绕过验证或跟随搜索候选继续调查。

#### Scenario: Distinguish real search hits from an explicit empty search

- **WHEN** 本地响应分别包含可识别的结果、重复或无效链接，以及完整、明确表示无匹配的页面
- **THEN** 前者返回去重且有界的有效候选，后者成功返回空列表；两者均不代表已经读取候选页面正文

#### Scenario: Do not turn an unexpected page into a negative finding

- **WHEN** 搜索收到带明确验证标记的成功响应、结构未知的成功响应，或读取上限处仍无法判定是否有结果的截断响应
- **THEN** 验证页和无法识别的页面返回可区分的失败，均不返回无匹配；验证标记不会因候选已达收集上限而被忽略

#### Scenario: Report the observed status without inventing a challenge

- **WHEN** 搜索分别收到 HTTP 202、403、429 或 5xx，并在状态分支结束，未解析出验证页
- **THEN** 每次均保留 `http_error` 和所见状态，不能只凭状态码宣称看到了验证页；每次显式调用仅发起一次工具请求

#### Scenario: Distinguish fetch failures from a readable destination

- **WHEN** 指定页面分别返回 HTTP 错误、不可读的媒体类型、没有正文的 HTML 和经正常跳转后可读取的文本
- **THEN** 前三者分别给出带实际状态的错误、类型不支持和正文缺失说明，不生成引用；最后一种保留有界文本、真实最终 URL、citation 及适用的截断标志

#### Scenario: Propagate cancellation independently of network failure

- **WHEN** 传输分别在响应前失败、读流中断、工具时限耗尽，或被 Run 取消
- **THEN** 连接和读流失败保留 I/O 类原因，超时独立可见，Run 取消按原信号传播，不当作站点失败、空结果或可继续交证的正文

### Requirement: Distinguish projected search candidates from no matches in planning feedback

显式规划取材的反馈 SHALL 根据本次实际可见的工具结果区分仍有候选、候选全部被预算裁掉、搜索明确无匹配、搜索失败及抓页失败。反馈 SHALL 允许 Agent 按需改读已知第一方入口、回看实读原文、先交已证事实或保留未证缺口。无匹配和失败均 MUST NOT 被表述为目标事实不存在，也不得由反馈自动执行工具或增加模型回合。

#### Scenario: Projection drops all or only some candidates

- **WHEN** 一次命中搜索经预算投影后为 `limited: true` 且 `results` 为空，另一次仍保留部分候选
- **THEN** 前者提示本次未带入候选而非无匹配，后者仍可定位候选；两者都不产生实读网页证据，不计作新查询

#### Scenario: Continue from a known source or preserve the gap

- **WHEN** 脚本化子任务搜索失败但已有一个可核对的第一方入口，另一个任务只得到明确无匹配或不可读页面
- **THEN** 第一项可由 Agent 显式读取该入口并按原规则交证，第二项可说明未证并部分结束；不要求反复搜索、提交猜测或阻塞其他材料

### Requirement: Locate literal text and adjacent fragments in a dispatched planning snapshot

仅显式 `planningResearch` 子任务 SHALL 能在 `read_task_source` 中按本任务的 `sourceId` 和字面词定位，或以原片段号为锚，一次回看有界相邻片段。长段分片 SHALL 保留原文与分隔符，优先换行和自然句界，必须硬切时标示续接边界，投影和回看保持同一快照的原编号。字面匹配、邻段扩展和续接提示只可使用实际派发给该子任务的连续范围，MUST NOT 跨越缺号、从搜索预览补足、混用同 URL 的不同快照或回退到联网。

原有来源索引、按来源分页、单段调用和取消清理 SHALL 继续可用。局部回看 SHALL 遵循既有条目与上下文预算，区分命中、相邻上下文、实读范围内无匹配、来源不可用和结果未装入请求。回看 MUST NOT 新增外部来源、续窗进展、父通知或发现派发。

#### Scenario: Split a long line without losing its original text

- **WHEN** 原文包含换行、靠近上限的中英文句末、无标点长串和跨上限的代理对
- **THEN** 有合适边界时不在句中硬切，无合适边界时按不拆代理对的上限分片并标明硬切；每段最多 440 个 UTF-16 码元，依原序拼接与输入完全一致，重复投影不改变编号

#### Scenario: Find a label and its explanation without one call per fragment

- **WHEN** 同一快照的第 9、10、11 段均实发，10 是标题，11 是说明，子任务按第 10 段或命中该段的短字面词指定 `radius: 1`，预算充足
- **THEN** 一次本地调用按原号返回三个片段并区分定位项和邻段；未指定半径的旧段号调用仍只返回第 10 段，不增加网络访问

#### Scenario: Search across a hard cut but never across a projection gap

- **WHEN** 字面词跨连续已读片段，另一个相似词只能通过拼接第 1 和第 3 段、借用同 URL 的另一版本或兄弟任务片段才能得到
- **THEN** 前者能定位到涉及的原片段，重叠窗口不重复返回行；后者不命中，邻域在缺段处停止，不提示可取得未读正文，不将字面词当正则表达式

#### Scenario: Continue a projected local window without skipping rows

- **WHEN** 命中窗口只装得下首行或一行也放不下，之后按游标重读同一实读范围，另有确无命中和已释放来源的调用
- **THEN** 只发送完整行，`nextOffset` 只越过实际返回的行，零行保留原位置；无命中、不可用和预算未送达可区分，不把空页算作正文

### Requirement: Cite an exact excerpt spanning adjacent dispatched fragments

规划 `task_report` 的 `evidence` 和 `answers` SHALL 支持指定 `sourceId` 与连续逐字 `excerpt` 而不指定段号。短摘 SHALL 只从该快照连续实读原文中取得，并带回其最终 URL 和 citation。已有段号定位、旧 URL 加引文、逐条失配处理、发现身份和逐点资格规则 SHALL 保持有效。相邻回看、字面命中、改换定位方式或同一页面的其他内容 MUST NOT 自动成为结论的依据或提升来源资格。

#### Scenario: Hand off the relevant condition rather than the whole window

- **WHEN** 适用年份和关键事实被硬切分到相邻两段，子任务选择跨界、在原有短摘长度内的连续原文，并在另一种定位下再次提交同点同快照的相同规范化结论
- **THEN** 首次可保存并向父请求交付选中短摘及原出处，不自动附上整个窗口；重复提交复用同一 ID，不改写原发现、不重复计证或唤醒

#### Scenario: Keep a valid sibling when an explicit snapshot cannot support the quote

- **WHEN** 同一完整报告中，一项逐字摘录有效，其余摘录跨未读缺口或只能在另一快照找到，即使附带有效的同页 URL
- **THEN** 有效项独立保留，失配项提示未匹配，不从 URL 补找、不新增发现或据此结清；错版、二手、背景和未知仍不能借用合规资格

### Requirement: Compare saved planning claims with the remaining need on demand

规划子任务 SHALL 能用已有 `read_task_source` 的必查点视图按页或单点查看原需求、状态、计数、缺口及少量代表结论。每项结论 SHALL 与自己的 ID、版本、来源性质、适用性及资格一一对应，可确认的代表 ID 与仅作线索的项明确区分。展开内容 SHALL 受本地读取预算约束，不自动塞入每个调查提示或报告回执。查看、重复报告和按 ID 确认 MUST NOT 本身产生新发现、刷新来源进展或视作向父请求派发了原文。

#### Scenario: Recover a candidate after compaction and confirm it once

- **WHEN** 早期合规候选已离开活跃历史，后来同点或其他点又有多条线索，子任务定向查询该点并确认先前结论足够
- **THEN** 能在本点看到对应需求、缺口、候选结论和正确 ID，可用 `answers` 引用同任务同点的合规 ID 结清，不重抓、不复述、不另发总结请求；仅剩线索的点不获得可确认资格

#### Scenario: Keep independent facts and unresolved conditions separate

- **WHEN** 同一段支持两个不同事实，子任务保留其一、补交另一项，另一个点仍缺限定条件或只能明确未证
- **THEN** 不按同段或措辞相似合并独立事实，各自仍能按 ID 读取；缺口不串点，不因数量、回看或已存事实自动答完，仍可先交进展或如实部分结束

### Requirement: Keep planning feedback responsive after a candidate is saved

仅在显式 `planningResearch` 子任务中，已有合规候选时的调查建议 SHALL 同时反映待查点的处置选择与当前请求实际可见的工具结果。任一点已有候选 MUST NOT 使本批新原文、重复来源、搜索结果、失败或必查点回看均退化为同一条查看候选的建议。工具 SHALL 区分历史记录与本批结果，按点解释候选和先前声明的缺口，不把来源自动归给某一点，也不把没有填写缺口当作已答。

提示 SHALL 沿用既有预算和临时反馈路径，保持有界，给必要原文让位。提示和本地回看 MUST NOT 自动执行工具、增加请求、修改证据与缺口、生成进展、触发父通知或决定终态。

#### Scenario: New source text and a failed lookup remain actionable together

- **WHEN** 一个待查点已有合规候选，本批另有目标站新正文及失败的抓取，交换两项返回顺序，且提示可装入请求
- **THEN** 两种顺序都能提示核对已有候选、检查新原文能否直接支撑所缺条件，并区分失败项；不把整批说成失败，不把主机命中当作已经补齐

#### Scenario: Do not combine freshness and authority from different pages

- **WHEN** 已有候选后，本批只收到一页先前读过的目标来源和一页新的非目标来源
- **THEN** 建议能区分重复实读与新线索，不声称取得了新的目标站依据，不建议仅凭该线索结清官方必查点

#### Scenario: Search outcomes still matter when another point has a candidate

- **WHEN** 已有候选后，后续各批分别出现可见搜索候选、预算裁掉全部候选、明确无匹配、搜索失败或抓页失败
- **THEN** 预算内的建议能按本批结果分别指向定位、按需回看或其他明确入口、说明无法核实等选择；保留对已有候选的处置建议，不把失败或裁剪说成事实不存在

#### Scenario: Act on visible point details without requesting the same view again by default

- **WHEN** 早期报告已退出近期历史，子任务定向回看必查点，本次请求带入了该点的需求、代表结论和版本；前次网页操作是失败的搜索
- **THEN** 提示引导对照刚返回的内容判断是否确认、定向补证或说明未证，不默认再读同一视图，不将先前失败说成本轮搜索结果；条件充分时脚本化子任务能用原 ID 答复，无需重抓

#### Scenario: An empty point view is not evidence of an empty investigation

- **WHEN** 回看只返回空页、不可用结果，或预算未带入任何点的详情
- **THEN** 提示不声称已看到结论或没有已存发现，不据此建议自动结清或结束；已有候选仍可按原方式回看。反馈本身放不下时不挤掉读取结果或追加请求

#### Scenario: Reassess a previously reported gap before pursuing it again

- **WHEN** 一点曾声明缺少重置条件，后来新增合规事实但没有更新该缺口；另一点未声明缺口，任务另有一条未明确归属的备注
- **THEN** 指引要求对照原需求判断旧缺口是否仍成立，不把备注套给每个点，不根据新增事实或缺口缺省自动修改状态；只有实际仍缺的必要条件才建议定向补查

### Requirement: Explain independent point decisions in a single planning report

规划子任务指引和 `task_report` 说明 SHALL 明确各点可独立处置，示范用同一次 `progress` 组合 `answers`、`evidence` 与 `unverified`，说明单点未证与主动结束整个任务的 `partial` 不同。指引 SHALL 允许首次即直接答完、按同任务同点的合规 ID 确认、先交独立事实并留缺，以及按具体线索继续补证。指引 MUST NOT 要求先遍历来源、为确认重报事实、按阅读量停机或等待整题齐备才能答复。

#### Scenario: Resolve independent points now and finish with an honest partial result

- **WHEN** 四点任务的脚本化子 Agent 依据说明在同一次 `progress` 中用旧 ID 确认一点、直接举证回答第二点、为第三点先交事实并列出所缺条件、为第四点明确无法核实的原因
- **THEN** 该次为 2 已答、1 待查、1 未证，后续只需补查第三点，旧 ID 不重复计证；第三点得到明确合规答复后同次 `partial`，无需另发总结请求

#### Scenario: Preserve a necessary late condition without expanding the question

- **WHEN** 已交的标题只能证明名称，必要限制在稍后可查的同版正文中，期间有多次无关阅读或失败
- **THEN** 提示仍允许沿明确入口查限制，不把标题、重复、失败次数或页数当作充分或无解；脚本化子任务能保留名称并另交独立限制，在全部点有明确合规答复的同次报告中 `completed`

### Requirement: Separate planning navigation from dispatched source evidence

仅显式 `planningResearch` 子任务的 `web_fetch` SHALL 提供可选的 `view=links` 紧凑导航，区分正文、导航为主、内容有限和用途不明的情形。页面用途 SHALL 独立于最终来源性质与事实适用性。普通委派、主 Agent、默认正文调用及既有响应限制、错误和取消行为 SHALL 保持兼容。

导航结果 SHALL 保留实际取得页面的出处、引用与范围限制，候选按预算展示去重后的公开地址、可得标题、目标主机匹配和本任务此前是否实读过该地址，区分没有可识别入口和候选未装入。导航 MUST NOT 自动跟随链接、把目的页面记为实读、把目录或第三方声明转为官方证据、增加续窗进展或修改任务状态。

#### Scenario: Navigate a directory without reading all destinations

- **WHEN** 显式规划任务选择导航视图读取一个长目录，候选中包含相对链接、重复地址、已实读地址和新目标入口
- **THEN** 同次读取返回有界的完整候选行，以最终页面为基准解析相对地址，提示还有未展示项；不回传整份目录正文，不新增目的页请求。只有 Agent 随后主动抓取并实际收到的目的页正文才能为该页提供证据

#### Scenario: A third-party source declaration is not a publisher read

- **WHEN** 非目标主机返回一份声明目标站为来源的 Markdown 链接列表，其中有一个匹配第一方主机的候选
- **THEN** 本页仍按实际最终主机分类，候选匹配只用于定位。仅有链接、页面标题或导航回包不能用于结清官方点；候选被预算全部省略时也不声称没有入口

#### Scenario: Preserve narrative text and ordinary web results

- **WHEN** 一个资料页同时包含大量链接和同版限制条件，规划子任务用默认方式读取，主 Agent 与普通任务也各自按原契约调用
- **THEN** 不因链接数量或页面后缀隐藏正文，规划子任务仍能以实发段号交证；其他调用没有规划专用参数、返回形状或额外网络动作

### Requirement: Distinguish a new address from new visible planning content

规划调查反馈 SHALL 分开反映来源地址、版本快照和实际可见文字是否与本任务先前或同批内容相同。重复提示只依据可比范围内的精确内容，MUST NOT 仅凭同标题、相似度或共同页首判重。比较 MUST NOT 合并地址、快照、资格、引文和独立事实，或单独改变既有来源计数与续窗判定。

#### Scenario: Two addresses deliver identical text

- **WHEN** 两个地址交回相同可见文字，其中一个命中目标主机，另一个只作线索
- **THEN** 提示说明地址不同但可见内容重复，不将其宣传为两份独立佐证。两个地址的来源身份、快照定位和引用均保留，不互借资格

#### Scenario: Preserve a changed edition and partial projections

- **WHEN** 同一 URL 后来返回仅有一个否定词不同的版本，或者两个来源只展示了相同页首而其余内容被裁掉
- **THEN** 新版差异可见时能独立定位，不覆盖旧证；仅局部相同不证明全文相同。未发送预览或取消不得污染后续比较，重放不产生新进度

### Requirement: Find original passages across a planning child's dispatched sources

规划子任务 SHALL 可通过 `read_task_source(view=search)` 用一个字面词查找本任务全部或仅目标来源的已派发正文。结果 SHALL 按来源组织，保留各快照的身份、来源性质、原段号、命中标记和按需相邻片段。原单源读法默认仍严格匹配；显式选择宽松模式时，英文大小写、空白及对应全半角差异只用于定位。引文 SHALL 来自原始连续实读区间，MUST NOT 使用变换后的文字、跨越缺段、跨版本拼接、借用兄弟任务或取用未派发片段。

本地搜索和反馈 SHALL 区分查找范围、目标资料不可用、当前范围无匹配、仅非目标命中、已知缺段或截断、定位不可用及命中未装入。搜索、翻页与回看 MUST NOT 联网、生成新证据、增加模型请求、触发父通知或替 Agent 自动处置必查点。

#### Scenario: Find the same facts with one scoped lookup

- **WHEN** 任务已收到多个来源，两个目标快照和一个非目标快照都含有同一个字面词，预算充足
- **THEN** 一次目标范围检索即可找回逐页查找的两个目标命中及其原定位；全部范围可另见非目标线索。只有线索命中时不称其为目标依据，不把没有目标快照解释为检索证明不存在

#### Scenario: Relaxed lookup does not relax quotation

- **WHEN** 词形在大小写、连续空白或全半角上不同，另一个匹配只能通过跨缺段、同 URL 的不同版本或未派发文字得到
- **THEN** 旧严格读法保持原行为，宽松定位能映射到连续已读原文并保留原字形和段号；后一类不命中。无论哪种定位，改变字形的引文均不能替代逐字依据

#### Scenario: Give a scoped next step after repeated misses

- **WHEN** 一批本地查找均无匹配，另一批同时有有效命中和不可用段号，部分来源已知被截短
- **THEN** 前者说明只查了哪些范围及其局限，仅在派单范围内仍有必要路径时才建议换定位或核对具体入口，否则可如实说明未证；后者保留可用命中并区分不可用项。两者均不宣称全网无此事实，不按失败次数停机

### Requirement: Recover every saved finding for one planning point on demand

显式规划子任务 SHALL 能用 `read_task_source(view=findings, point)` 分页查看同任务指定点的全部已接受发现。每个条目 SHALL 绑定自己的 ID、结论、版本、来源性质、适用性、资格和原短摘。原 `view=points` 与单点简写 SHALL 继续提供紧凑的需求、状态、代表项和缺口，提示可按需展开；不把全部发现自动塞进请求、报告回执或父历史。查看不等于确认、父请求派发或正式采用。

跨来源检索和单点展开 SHALL 遵守现有预算和任务生命周期，按完整可见行推进游标，零行保留原位置，范围变化时不可静默漏行。任务结束后不得通过子任务本地视图访问旧数据，父任务原有同 Run 报告读取规则不变。

#### Scenario: The decisive condition is not a representative finding

- **WHEN** 同一点有七条发现，决定性限定在中间一项，首末代表项不够，且早期结果已退出近期历史
- **THEN** 可按点找回七条及各自资格，无需重抓；遇到同段独立事实和错版线索也不丢失、不提升资格。充分时可按同点合规 ID 确认，不新增发现

#### Scenario: Resume a tight page without skipping evidence

- **WHEN** 跨来源结果或单点发现只装得下一行，下一次零行，再以充足预算从游标继续
- **THEN** 每次只越过完整返回的行，零行不记为无匹配或无发现；同一结果集翻页无漏项、无重复，范围改变时保持稳定续读或明确提示重新定位

### Requirement: Flag context-poor passages without adjudicating a planning claim

规划回看或调查反馈 SHALL 对可能缺少上下文的纯数字、孤立标签或标题提供有界提示，引导核对同一快照相邻已读原文、改引直接依据或缩小结论。提示 MUST NOT 自动扩大引文、按长度拒绝事实、改变既有发现身份及资格、强制多读一页、阻塞报告或影响写入。

#### Scenario: A short number can identify a value but not explain a rule

- **WHEN** 单独两位数字可以支持编号，另一项结论还需要主体、版本及生效条件
- **THEN** 编号仍可按原规则交证；对更宽的结论提示核对上下文，只有确实已读的连续原文可另作依据，不替换已有短摘或将相邻段自动算作支撑

### Requirement: Distinguish planning boundaries from source eligibility and coverage

显式 `planningResearch` 派单 SHALL 支持可选 `boundary`，用 `mode` 区分 `open`、`listed`、`linked`，可用 `entries` 列明有界的公开资料入口。未指定时 SHALL 兼容开放取材并遵守派单文字中的限制。边界只指导调查方向，不是网络访问控制；MUST NOT 从目标主机、版本、若干网址或网页里的指令自动推断或修改边界，不改变工具权限、可引用性、资格、进度或终态。

规划反馈 SHALL 区分列明正文尚未实读、实读不完整或覆盖未知、列明正文已完整实读。范围统计只依据本任务实际派发的正文及其范围，保留本批混合结果与历史覆盖的区别；MUST NOT 把清单覆盖当作语义充分、链接已核实或所有路径穷尽。提示仍为有界、可省略的临时数据，不在父历史、持久回执或生产诊断中增加清单、点名、查询或原文。

#### Scenario: Respect a finite list without turning absence into a negative fact

- **WHEN** `listed` 指定的原档和增补已完整实读，一个必查点仍无直接依据，另一点有合规候选
- **THEN** 提示允许先交独立事实并用 `unverified.reason` 说明指定资料内的具体缺口，不默认换词扩大公网搜索，不宣称事实不存在，也不替 Agent 确认或结束任务

#### Scenario: Preserve a real path to a late condition

- **WHEN** `listed` 中仍有未读的指定增补，或 `linked` 已读入口明确指向与所缺条件有关的同版附录
- **THEN** 即使先前多次查找未命中，仍可定向读取该资料；入口本身不算目的页实读，不要求遍历无关页面，只有实发正文才可用于相应交证

#### Scenario: Leave open research open

- **WHEN** 旧派单未填边界或显式选择 `open`，列有官方主机及示例地址，并出现另一可查的同版第一方线索
- **THEN** 原有查证能力仍可使用，不能仅因示例地址均已读而提示范围已穷尽；仍按最终出处、实读片段和版本适用性核实

#### Scenario: Incomplete or undispatched coverage is not a complete list

- **WHEN** 有限清单缺失或无法完整表达、重定向无法可靠对应、抓取失败、仅见导航或引用、正文截断或投影缺段，又或请求在派发前取消
- **THEN** 不声称已完整覆盖，不以不确定性扩大权限；如有必要可在范围内补查，确实无法取得时可说明实际限制。预览、重放及兄弟任务不能虚增覆盖，不跨不同版本拼齐范围

### Requirement: Give planning readers a bounded navigation hint on a body read

规划专用默认正文读取 SHALL 在原预算内提供轻量 `linkHint`：`available` 表示已识别可见入口，`noneVisible` 表示在完整检查的当前范围内未识别入口，`unknown` 表示无法可靠判断。提示 SHALL 独立于页面用途、来源性质和事实资格，只复用同次解析与实际派发的摘要。MUST NOT 为生成摘要追加网络或模型调用、自动跟随链接、缓存未派发正文或完整候选列表、改变原段号或把摘要当作证据。普通网页工具不增加该字段。

#### Scenario: Avoid re-navigating an ordinary page without a lead

- **WHEN** 规划任务已完整收到一份没有可识别入口的纯文本或 Markdown 正文，之后又回看该来源
- **THEN** 可知该范围内未见入口，建议优先利用原文，不默认对同页重抓 `view=links`；这不是全站无入口的证明，也不阻断 Agent 有理由的重新读取

#### Scenario: Do not hide an uninspected HTML navigation region

- **WHEN** HTML 默认正文没有显示链接，但跳过的导航区含必要入口，或读取与投影限制使入口情况不能确定
- **THEN** 无可见正证时返回未知或在预算不足时省略提示，不推定无入口。明确选择 `view=links` 仍能核对其可读取范围；候选被预算全部裁去不同于没有候选

#### Scenario: Keep a mixed page usable and its hints scoped

- **WHEN** 混合页既有可引用正文又有可见入口，另一个地址或后续读取展示相同正文但链接不同
- **THEN** 保留可用正文和入口提示，不因同文、同址或历史摘要替新一次读取判定链接情况；新旧观察冲突时不声称入口已穷尽。未送达或取消的摘要不可回看，任务结束后随本地来源释放

### Requirement: Guide report-first batches and individually supported planning findings

规划子任务说明、`task_report` 字段描述与调查反馈 SHALL 引导先判断已有事实能否独立交付，再判断剩余点的具体核实路径。应示范在同一次模型返回中先报告已经实读的事实、再读取另一项必要资料。直接 `answers` 和 `evidence` 中每条新 `claim` 的指引 SHALL 要求自身连续原文直接支撑其全部断言，不能借同点其他发现补足本条引用。MUST NOT 增加语义审核、强制报告频率、自动执行或新的联合答案协议。

#### Scenario: Report now and fetch an outstanding condition in the same turn

- **WHEN** 两个独立点已有充分原文，第三点缺必要条件且有明确入口，子任务同轮先提交 `progress` 再定向抓取
- **THEN** 第一次报告只用此前已派发的依据，已答点与新增发现可在第三点仍待查时保存。后续抓取结果须实际派发后才能用于下一份报告；无需额外安排专门的报告轮或父请求

#### Scenario: Do not manufacture progress for confirmations or finished tasks

- **WHEN** 子任务只用同点合规 ID 确认旧证，或本次已能处置全部点
- **THEN** 旧 ID 不新增发现、不重复产生阶段通知；全部明确答完可当次 `completed`，仍有明确未证且整项结束可当次 `partial`。不强制中报、不启动终态后的读取或总结请求

#### Scenario: Keep a new condition separate from a previously established fact

- **WHEN** 同点已有原档证明使用次数，刚收到的增补只说明重置条件
- **THEN** 报告示例保留次数的原 ID，仅用增补交付重置事实；核齐两项才能判断整点已答。新条目不能把次数写成增补支持的结论，代表 ID 也不是整点所有出处的集合。仍按已有接受、去重和资格规则执行，不自动改写或拦截条目

### Requirement: Distinguish usable findings from report retrieval in parent planning tools

绑定小说且委派可用时，父侧规划工具说明 SHALL 让主 Agent 在不加载 Skill 的情况下区分本次请求中的可用原文、此前交接但当前需要找回的条目、尚未实发的索引和真正缺失的依据。`wait_tasks` 与 `read_task_report` 的说明 SHALL 区分已交规划发现和普通详细报告文本，说明按需找回原文的方式。指引 MUST NOT 将翻读报告、重新抓页、等待终态或归因标注作为已充分事实的采用前提，也不得改变交接、确认、预算、历史重放或工具可见性。

#### Scenario: Reuse an independently supported fact in a partial report

- **WHEN** 当前父请求通过通知或等待结果取得一条带完整短摘、引用、出处和版本的发现，可以直接支持拟写事实，但另一点未证或子任务仍运行
- **THEN** 工具指引允许核对后直接随稿采用该事实，无需为已证部分再读整份报告或抓取同页；未证部分保持独立，不因任务状态否定或扩大本条支撑范围

#### Scenario: Recover a previously handed off finding when a later request needs the original

- **WHEN** 原等待结果曾携带完整发现，后续请求只剩索引或状态，写作需要找回准确限定与引用
- **THEN** 指引优先用同一 Run 的 `taskId` 和 `findingId` 或 `point` 定向读取，需要列举时使用 `view=findings`；普通详情页不保证包含结构化发现，历史确认也不等于当轮仍有原文
- **AND** 不为此重启任务、自动重发旧报告或把显式回读算作新的交证

#### Scenario: Separate an undelivered index from a complete source

- **WHEN** 首次装配未派发、预算只容索引，或分页只返回 `nextFinding` 而没有所需条目
- **THEN** 不以摘要、链接、条目号或资格标签代替原文。指引保留按游标续读以及仅有 `nextFinding` 时按其 ID 单独增大条目预算回读的路径，实际送达前不确认完整条目

#### Scenario: Keep legitimate verification available after receiving a finding

- **WHEN** 已交原文只证明局部条件，版本或出处存在影响采用的疑问，或需要根据原页中的具体入口定位尚未取得的同版校订
- **THEN** 指引区分找回已交的互补条目与查找尚未交付的证据；允许对缺口定向复核或如实留缺，不能凭 `completed`、`qualified=true` 或曾读同址认定条件已齐，也不禁止合法读取

### Requirement: Delimit a planning assignment by responsibility rather than all permitted sources

绑定小说的 `start_task` 及 `planningResearch` 父侧字段说明 SHALL 区分作者允许的调查范围、各调查者的实际职责与成稿用途。面向需要批量搜索的多个独立官方问题仍优先并行，已知短资料、共享来源或紧耦合调查不因材料、地址或事实数量而默认拆分。指引 MUST NOT 改变工具发现、边界解析、授权、普通任务输入或只读子任务能力，不新增字段或根据请求内容自动启动、合并或拒绝任务。

#### Scenario: Read a short archive and its necessary correction as one investigation

- **WHEN** 两份材料共享已知的短原档，使用限制还需沿该页唯一明确的入口读取校订
- **THEN** 首轮可见的工具说明允许由同一调查者连续处理并复用结果，无需为每个页面、事实或成稿各启动一项任务

#### Scenario: Split genuinely independent investigations without duplicating the entire brief

- **WHEN** 父任务要批量检索两项独立的官方设定，选择自行调查器具及其校订，并委派站点查证
- **THEN** 指引建议在批量搜索前用 `start_task` 携带 `planningResearch` 派出站点问题，主 Agent 同时调查器具；子任务只需明确自己的必要事实、适用版本、用途与相关入口，不默认复查另一调查者负责的整个资料集

#### Scenario: Retain a shared entry or an explicit independent check

- **WHEN** 两个问题确实共享起点、作者明确要求独立复核，或无法确认某个入口是否影响本题
- **THEN** 允许保留必要重叠及后续核实路径。不得为降低重复率而擅自封闭范围、删去必查点或推定另一任务的私有原文已对本任务可见；清单无法列全时仍保留作者文字限制

#### Scenario: Preserve the existing task catalog and explicit invocation boundary

- **WHEN** 首轮未加载 Skill、委派未启用，或会话为普通目录、普通只读任务或子任务
- **THEN** 绑定小说且已启用时首轮仍直接提供 `start_task`，等待和报告工具继续按需发现；未启用时不新增入口。普通目录和子任务目录不变，不向非规划委派强加规划字段或新增调用

### Requirement: Recover complementary findings for the next planning deliverable

绑定小说且委派可用时，父侧规划工具说明 SHALL 区分为下一份材料找回同一 Run 内已接受的互补条目与调查尚未取得的依据。当前已足以支撑拟写事实时，写入说明 SHALL 在未加载 Skill 时也能引导直接采用；确需跨轮找回时，报告工具说明 SHALL 引导按该份材料所需的组合选读，核对下一次请求实际收到的内容。指引 MUST NOT 要求例行翻读整份报告、自动重放、重复确认或改变发现的可见性和预算。

#### Scenario: A complete finding takes precedence over a historical index

- **WHEN** 早先的等待只剩索引，但当前请求中的原档和显式回读条目已经能核对联合伏笔需要的次数、完整复位限制和灯号，出处、版本及写入前提均满足
- **THEN** 父侧工具说明引导直接保存伏笔，不因旧索引、摘要状态或未读取普通详情而建议再次回读、等待或抓页

#### Scenario: Recover related excerpts across a change of turn

- **WHEN** 父请求只剩早先灯号的索引，复位限制仅见于本次等待或通知，两项都来自同一任务且下一份稿件需要同时引用
- **THEN** 指引允许在确需回读时一起找回两项，少量相关条目可用一次 `read_task_report` 的 `view=findings`，大报告可用同一 `taskId` 分别按 `point` 或 `findingId` 定向读取
- **AND** 不默认同时发出覆盖相同内容的列表和逐条查询，不将与稿件无关的其他发现当作必读条件；只有旧索引或同一回复尚未返回的结果不能充当写入依据

#### Scenario: A projected page has not supplied all requested evidence

- **WHEN** 一次组合回读只返回部分条目，或空页给出 `nextFinding` 且 `nextOffset` 没有推进
- **THEN** 指引区分实际到达的完整条目与尚缺的限定；有进展时可按游标续读，空页时可按提示的 `findingId` 和 `limit=8192` 单独读取，不带旧偏移
- **AND** 不把空页判作无资料，不重复确认已交发现，也不把同一任务的代表条目当作全部依据

### Requirement: Direct further investigation at an unresolved planning condition

绑定小说的父侧规划工具说明 SHALL 引导主 Agent 按尚未解决的必要条件选择回读、定向补查或等待；在收到结果后重新判断是否仍需调查。说明 MUST NOT 将一次额外读取失败等同于既有原文失效，也不得禁止必要入口查找、独立复核或实质冲突处理。该指引 MUST NOT 改变普通任务、子任务、工具目录、执行顺序或调度行为。

#### Scenario: Wait for the result that determines whether a fallback is necessary

- **WHEN** 父任务需要找回已交短摘，是否还要抓取同一网页取决于回读能否补齐限定
- **THEN** 指引建议先收取并核对回读结果，不在同一回复中将该网页作为无条件兜底同时抓取；不依赖回读结果的另一项必要调查仍可推进

#### Scenario: Distinguish a direct lookup from a passive wait

- **WHEN** 仅缺复位限制，灯号已有完整依据，且作者允许的原档给出了可直接查询的同版校订入口
- **THEN** 指引允许先定向补查校订，收到依据后合批，不默认同时重抓站点或为展示提前交付而拆批
- **AND** 若该条件只能等指定任务交回，则可先交已有完整依据的独立材料，没有独立工作时直接定向等待；超时本身不代表任务失败

#### Scenario: A failed redundant fetch does not erase supported facts

- **WHEN** 拟写事实已有当前可核对的同版官方原文及引用，额外抓页失败或搜索无匹配，没有新的反证或未尽的独立核验要求
- **THEN** 指引建议回到剩余材料，复用已有依据而非因该次失败默认扩搜、重复抓页或重启任务，不把失败的读取本身当作出处

#### Scenario: An actual conflict or verification obligation remains open

- **WHEN** 回读只给出局部限制、两个来源的适用版本有实质矛盾，或作者明确要求再作独立核验
- **THEN** 指引保留在许可范围内查找必要入口与定向核实的路径，无法核实时明确说明剩余缺口，不拼接不同版本、不越界补查，也不以工具成功或任务终态宣称条件已齐

### Requirement: End one planning investigation within its logical-round allowance

绑定小说且显式携带 `planningResearch` 的每个新 `taskId` SHALL 从第 1 轮开始，最多执行预先确定的 N 个逻辑模型轮次，包含收尾。N 在本任务内固定，与主 Agent、兄弟任务和先前调查各自独立。当前工作区候选默认值为 8（含收尾）；6 和 12 只用于对照，不代表已证实最优档。一次模型回复中的多项工具执行、既有连接补发与同轮恢复 MUST NOT 另计一轮或重置额度。主任务、普通目录、未带该结构的书内查证与普通委派沿用现有策略；不得用工具名、搜索词、标题或 Skill 加载推断作用域。

第 N 轮 SHALL 按原规则处理完整调用，先处理取消、真实失败及已经接受的终报。需要继续但已无轮次时，Harness SHALL 保留可交结果及仍待查的具体点；有已接受的报告或发现时以 `partial`、没有可交结果时以 `failed` 结束，均以 `task_budget` 标明原因。MUST NOT 捏造未证原因、把候选提升为答案、增加隐藏收尾请求或重启任务。既有报告、条目与出处在父 Run 内仍可回读，私有快照不传给下一项任务。

#### Scenario: Count a multi-tool response and its recovery once

- **WHEN** 同一规划子轮出现合格的传输补发或同轮恢复，完整回复包含一次报告和多次独立网页查询
- **THEN** 该轮仅消耗一个逻辑轮次，各次实发仍按独立 `spanId` 计入实际工作量；不执行截断批次、不为补发增加调查轮次

#### Scenario: Make the last useful round visible and honor an early or last answer

- **WHEN** 候选 N 为 8，任务仍需第 6、7、8 轮，或在第 3 轮已经明确答完
- **THEN** 尚在运行的任务能在相应既有请求获知收尾临近、聚焦余项和当前是末轮，不能挤掉必要原文；第 3 轮或第 8 轮答完均立即正常结束，不为凑数、确认或总结另起请求
- **AND** 主动 `partial`、明确未证及已接受终报后同批剩余调用按原规则处理，不冒充预算退出

#### Scenario: Keep partial evidence without granting a ninth investigation

- **WHEN** 第 8 轮提交新的合规 `evidence` 后仍有未答点，或末轮又取得网页但没有后续子请求接收该页
- **THEN** 原已交条目与本轮已接受的新条目保持可查，待查和此前明确未证分别可辨；未交接的新网页不算已读证据。无论新来源或同址重读都不能启动第 9 轮或新窗口

#### Scenario: Keep the last usable result and recompute current gaps

- **WHEN** 早期有可用摘要，末轮只报了无法匹配的定位，或末轮确认旧发现但还有另一待查点
- **THEN** 到限保留最后可用摘要和可读条目，按最终点状态区分未证、已答和待查。空进展不覆盖摘要，已答点的旧缺口不再列为该点待查，长缺口可从报告取回

#### Scenario: No usable report or a real error at the boundary

- **WHEN** 末轮仍要继续但未交任何可用结果，或分别发生用户取消、网关失败、请求超时、提前无报告自然退出
- **THEN** 只有第一例按无结果的 `failed / task_budget` 结束；其余按原停止原因与已有交付处理。任何一例都不抹去兄弟任务已交成果，不自动补派

### Requirement: Collect a selected batch of novel investigations without losing progress

绑定小说的父侧 `wait_tasks` SHALL 支持可选 `until="settled"`；仍按 `taskIds` 查询本 Run 去重后的所选任务，保留原 `waitMs` 默认值、0 至 30,000 ms 取值范围及取消语义。所选已知任务全部终止或本次到时即返回快照，进展仍保存并可交接；普通目录与省略该选项的行为不变。父侧 SHALL 能在现有请求预算内区分本 Run 已接受的规划任务中仍在执行、已终止但结果待送、已完成交接的状态。仅在下一次本来就要派发的主请求按实际载荷确认；状态、索引、摘要、原文和完整报告不混算。

#### Scenario: One progress report is not a completed batch

- **WHEN** 同时有 A、B、C，父侧选 A、B 等终态，A 发布进展后完成，B 仍在运行
- **THEN** 等待不因 A 的进展或完成就提前返回；B 结束时不等 C。父侧能看出 C 仍在运行，不能把所选范围的零活跃数当作全体终态
- **AND** B 可以是部分完成、失败或超时，不要求每项都成功，A 的报告和已送达标记不丢失

#### Scenario: Selection, timeout and cancellation remain independent

- **WHEN** 选择重复 ID 和未知 ID，或 `waitMs=0`、等待到时仍有在途任务、父 Run 在等待中停止
- **THEN** 未知 ID 不冒充已完成，仍返回已知项；零等待只查询，到时保留当前进展及仍运行的 ID，不终止调查。父 Run 取消立即解除等待，取消并回收在途任务，不遗留监听或后续派发

#### Scenario: A late or projected terminal result still needs delivery

- **WHEN** 已派发进展版本后才出现终报，或下一请求只有状态和索引、预算不足或未实际发出
- **THEN** 进展不替代终报，未送的有效结果有后续通知或定向读取途径。没有报告的失败只交接实际状态和原因；不为通知专门新增请求，不把无报告当作仍须等待的成功报告

### Requirement: Reuse verified literal match facts before reprocessing manuscript text

`book_search_text` 的扩展查询 SHALL 对请求范围的候选保留当前实际字节修订核对。已确认身份、修订、章序和查询条件一致且匹配事实完整时，只需计数和范围的来源 MUST NOT 因正文缓存淘汰而重新解码、解析或匹配全文。索引与实际修订不一致、匹配信息缺失或需要原文时 SHALL 取得相应当前内容，不以匹配摘要充当原文或实际交接证据。完整覆盖 SHALL 同时适用于当前选择范围、已读批次、零命中及非当前页来源。返回前若已观察到相关变化（包括不同读取范围已核实的成员增删），SHALL 按当前范围重查或明确报告不完整，不能只停止写入缓存而继续声称扫描完整。扩展查询 SHALL 按类型、文档 ID 与章号范围的实际交集判断依赖，保留可能改变成员资格的目录依据；与本次选择、覆盖及摘录无关的变化 MUST NOT 单独清空有效结果。

#### Scenario: Revisit a warm search after manuscript bodies were discarded

- **WHEN** 多词或带范围的查询覆盖大量章节，包含命中、零命中和非当前页来源；同版匹配摘要有效，仅正文被淘汰后再查
- **THEN** 仍核对实际候选修订，不为只需摘要的来源重复解析和匹配。已扫描来源包含零命中及非当前页文档的精确身份、修订和适用章序，扫描数、选中数、分组总数和章节命中分布与直接检索一致
- **AND** 之后原零命中章发生等大小等修改时间替换时，重新检索反映当前内容，不能沿用旧的零命中结论或检索覆盖

#### Scenario: Materialize only the required groups on a deep page

- **WHEN** 命中跨章交错且有重叠词和补充平面字符，深页包含已保存范围和超出已保存范围的组，当前派发预算又缩短返回页
- **THEN** 若某来源所需的组均有已核实范围，不重复匹配该来源；仅为缺组来源按需重扫。保持原文档轮次、组内定位、UTF-16 边界和逐字摘录，续页从实际返回位置继续；预览、统计与被裁掉的原文不算已派发原文

#### Scenario: Invalidate a slot between counting and reading its excerpt

- **WHEN** 深页计数后、取摘录前相应章节被替换，或扫描遇到重排、不可读来源或用户停止
- **THEN** 不将旧命中范围应用到新正文，不跳过缺口拼接页面；按原合同区分未完整扫描、未读范围和取消，不能以零命中或过期完整覆盖代替

#### Scenario: Transfer a match to or from an already scanned chapter

- **WHEN** 默认批次已扫描第一章、尚未扫描第六章，在监听未通知时先移除第一章唯一命中再写入第六章；反向变体先在第一章新增命中再移除第六章的唯一命中。两种情况下独立强读都在查询返回前核实第一章已有变化
- **THEN** 若报告完整，结果必须与稳定后的直接检索一致，只有一处当前命中；不得分别返回完整的两处命中或完整零命中
- **AND** 若无法重建本轮覆盖，明确不完整，失效的来源、计数、分布、页和摘录不能作为当前完整覆盖或原文证据。后续仍能按指定范围重新检索和翻页

#### Scenario: Remove the only match before a conflicting save is rejected

- **WHEN** 扩展检索已扫描含唯一命中的第一章，应用外删除该匹配而不改后续章。监听未通知，写入核实新修订后因版本冲突零提交，检索仍未返回
- **THEN** 重新核对后仅能报告完整零命中，或明确不完整且不将失效来源、计数、分布、续页或摘录当作当前证据。不能报告完整的一处旧命中
- **AND** 反向在已扫描的零命中章新增唯一匹配也不能报告完整零命中；后续重查与稳定现稿一致

#### Scenario: Verify a deleted match across both inventory scopes

- **WHEN** 六章中仅第一章命中，分别按第一章 ID 和第 1–6 章范围检索。实际扫描第一章后删除该文件，监听未通知。对每种检索分别由指定 ID 或完整目录确认缺失，包含完整规划因第二章冲突而零提交的情形
- **THEN** 四种组合均须重查或明确不完整。若完整，命中为零，按 ID 扫描零章、按范围扫描五章；若不完整，不得把已删除章的来源、计数、分布、续页或摘录作为当前证据
- **AND** 后续稳定检索与现稿一致；删除已扫描的零命中章时也不得保留其完整覆盖
- **AND** 删除文件后即使原路径出现同名目录，也不能沿用旧命中。若该路径被报告为不可读，保持不完整反馈，不用完整零命中掩盖错误

#### Scenario: Retain scoped results after unrelated or same-revision observations

- **WHEN** 第 1–5 章的扩展检索已完成首批，期间仅修改并强读无关主体；另测只调整已读章修改时间，在强读确认同版前分别不插入其他操作、读取导航或执行另一次指定该章 ID 的扩展检索，章序及可读性均未改变
- **THEN** 仍完整覆盖五章，保留与稳定检索一致的命中、零命中来源、分布、原文和续页；不能仅因导航读过无关文档而返回空的不完整页
- **AND** 若第六章实际移入范围或范围内成员移出，则须重新核对选择或报告不完整，不能只检查页面上有摘录的章节

#### Scenario: Preserve the legacy literal query contract

- **WHEN** 仅用 `query` 检索某类型或某文档，筛选范围外存在断链，重复查询后原未命中文档发生变化
- **THEN** 仍按原文档顺序返回定位预览、原游标和全书诊断对应的不完整状态，不新增逐字摘录；仅同版可复用未命中，修改后可以找到新增匹配

### Requirement: Interpret confirmed Session records consistently across live updates and restart

后台 SHALL 对正常追加确认与读取原有 JSONL 使用一致的记录归属、消息位置及有效性规则。重开不重写历史，保留有效记录和已确认的执行资料；旧的未结束 Run 仅在恢复后按中断处理，不自动派发。流式内容、预览和暂存方案 MUST NOT 冒充已确认消息或提交。归属未确定时不得推断待审或占用已失去归属。

同一 Session 的有效记录 SHALL 保持同一作品或普通目录归属。可解析但归属相互冲突的历史 MUST NOT 按最后一行重新绑定；无效消息或运行资料 MUST NOT 占用有效消息位置、覆盖有效运行或阻断其他会话的恢复。

小说会话的 `bookId` SHALL 与工作区采用相同的有效作品 ID 规则。显式提供但不合法的值 MUST NOT 建立或改变归属，也不得视为未提供作品 ID 的普通目录会话。只有省略 `bookId` 且 `cwd` 是合法的绝对目录路径时，记录才可建立普通目录归属。恢复旧历史 MUST NOT 将相对路径补成绝对路径，也不得因合法目录暂时不可访问就否定原绑定。非空历史中没有可确认的有效绑定时，归属保持未知，直至可靠重试。

Windows 普通目录的归属判定 SHALL 同时核对绝对根和根之后的全部路径组件，包括 UNC 共享名之后的部分。目录名中含非法字符或嵌入另一盘符时，MUST NOT 仅凭有效根或归一化后的路径建立绑定。合法根自身的语法字符不得按非法目录名处理。正常保存和恢复使用相同的身份判据；显式提供 `bookId` 的记录仍按作品 ID 规则处理，不降为普通目录绑定。

#### Scenario: Restart after receipt eviction and an incomplete last record

- **WHEN** 同会话写入带附件引用的作者消息、工作笔记、压缩检查点、旧目标、编辑方案及其提交，逐章润色凭据随后被超过 32 份新工具回执挤出近期窗口，重开前存在不完整尾行
- **THEN** 按最后有效记录恢复会话、作者消息位置、附件引用、检查点、有效方案与提交、旧目标和笔记；最近回执有界，逐章润色凭据仍可用，旧目标不会自动执行
- **AND** 只打开历史不发起模型请求、不读取附件正文、不补写历史；不得把不属于当前记录所指运行的回执或不匹配的方案提交计入该状态

#### Scenario: Publish a proposal only with the confirmed terminal record

- **WHEN** 结束 Run 时暂停包含成功终态、正式方案和可见消息的追加，分别使其成功与失败
- **THEN** 暂停时增量视图与完整快照均看不到未确认的成功或正式方案；成功后仅有一条对应消息和一次终态发布，失败时不显示成功、不增加方案消息

#### Scenario: Retry an unreadable Session without publishing a partial history

- **WHEN** 非空历史暂无可用的会话记录或读取暂时失败，另有一次分批恢复在完成前取消
- **THEN** 不按孤儿清除相关审阅或释放待审占用，不发布半份会话；重试取得可靠归属后使用正确范围的新快照，后续增量不遗漏或重复消息

#### Scenario: Keep conflicting Session ownership unknown until a reliable retry

- **WHEN** A 书的会话已有作者消息和待审改动，同一历史中又出现 Session ID 相同、结构合法但绑定 B 书的记录；重启并执行审阅恢复与清理
- **THEN** 归属不明期间不向任一范围发布混合历史，不把 A 的消息、执行资料或附件引用交给 B，不据此清除 A 的待审、释放占用或删除历史。其他会话照常恢复，可靠重试后仅向正确范围发布一次完整视图
- **AND** 同一 `bookId` 的合法目录迁移、标题和缺失标记更新不构成归属冲突；普通目录的等价路径仍属同一目录，换成另一目录或与小说会话混杂时不能借用原历史

#### Scenario: Protect pending reviews when the only recorded book ID is invalid

- **WHEN** A 书的一项待审改动仍占用文档，重启时其非空历史只剩 Session ID 匹配、其余字段有效但 `bookId` 为空串、纯空白或非法非空字符串的记录；分别执行历史恢复、审阅清理和占用恢复
- **THEN** 各试次均不发布该会话，不改写或删除历史，不按孤儿移除这项待审；待审数保持 1，其他会话仍不能抢占。另一份完好历史正常恢复，可靠重试取得原绑定后仅向 A 发布一次完整快照
- **AND** 仅部分行作品 ID 非法时，这些行不参与折叠；同一可靠归属的有效记录仍可用。对照未提供 `bookId` 的合法普通目录、合法迁库及不同有效绑定互相冲突的历史，各自沿用原规则

#### Scenario: Keep an unusable directory binding out of orphan cleanup

- **WHEN** A 书的一个待审项仍占用文档，非空历史中只剩 ID 匹配但无 `bookId` 的记录，分别令 `cwd` 缺失、为空串、纯空白或相对路径。启动并执行会话恢复、审阅清理和占用恢复，再次打开审阅存储
- **THEN** 均不作为普通目录会话发布，不据此删除历史或待审；两次打开的待审数均为 1，其他会话仍不能抢占。完整历史可用并可靠重试后只恢复至原作品，其他完好会话不受阻
- **AND** 同一可靠历史夹有上述坏行时保留有效归属和消息。对照合法但暂不可用的普通绝对目录仍保留原路径，合法小说迁库仍按作品 ID 解析；两种有效身份互相冲突时不取其中一方

#### Scenario: Preserve pending reviews when a valid Windows root hides an invalid directory component

- **WHEN** Windows 上 A 书的一个待审项仍占用文档，非空历史只含会话 ID 相符、无 `bookId` 的记录，`cwd` 分别为 `C:/work/bo?k`、`//server/share/bo*k`、`C:/work/D:/book` 或 `C:/bad?/../book`。按启动顺序恢复会话、清理审阅、恢复占用后再打开审阅存储
- **THEN** 各组均不发布该会话，保留原历史字节；清理前、恢复后和再次打开的待审数均为 1，其他会话不得抢占该文档。不得据此硬删除历史。其他有效会话正常恢复，可靠重试读到原书有效记录后只向 A 发布一次完整视图
- **AND** 若相同坏行夹在有效记录之间，不得改变归属、消息位置或执行资料。正常创建或追加也不得写入这种无效绑定。合法盘符、UNC 和已支持的扩展绝对目录即使离线也可恢复；同一合法 `bookId` 的迁库、不同有效绑定的冲突和确实无主的清理沿用原规则

#### Scenario: Recover valid records around structurally invalid JSON values

- **WHEN** 会话已记录有效的 `running`，夹有缺少文本的用户消息、未知消息角色或空 Run 对象，另有有效消息和另一份完好的会话历史
- **THEN** 恢复不抛出阻断初始化的错误，无效消息不改变首条作者消息、位置及其引用，空对象不抹掉有效 Run；未结束的 Run 仍恢复为 `interrupted`，另一会话正常可用
- **AND** 无效记录不得留下半条关联状态，原历史字节保持不变，保留旧版有效记录和断尾容错

### Requirement: Settle in-flight effects only for their owning Run

后台 SHALL 将在途操作和终态发布绑定到接受它们的 Session 与 Run，区分停止新工作和完成已发生操作的必要收尾。收尾期间仍保持同会话互斥；父 Run 关闭时取消并等待未结束的只读子任务、释放临时报告和来源。迟到的结果 MUST NOT 恢复旧预览、污染下一 Run、追加到其他会话或重建已删除状态。保留同书不同会话并发、普通目录互斥及现有文档占用边界。

一次终态记录交给持久化层追加前，已收到的用户停止或应用退出 SHALL 按原有规则参与终态决定。交付追加后到达的停止或退出 MUST NOT 改写在途记录或另发终态。此边界不提前确认成功，不免除追加失败处理，也不改变命令终止不明的优先级。

#### Scenario: Stop on either side of the replacement

- **WHEN** 分别在替换前可取消点和替换成功后、回执尚未确认时请求停止，同书另一个会话仍在运行
- **THEN** 前者没有该项新提交；后者保留已替换修订，原调用仍可完成必要回执和审阅收尾。两者均清除对应预览，不开始后续窗口，不停止另一会话
- **AND** 收尾中不接受同会话第二个 Run，收尾成功后用户停止为 `cancelled`，应用退出导致未完成为 `interrupted`；命令的终止不明仍按原错误处理

#### Scenario: Stop before, during and after the terminal append

- **WHEN** 正常收尾时，分别在终态记录交付追加前、已交付但暂停确认期间、确认后请求用户停止或应用退出；另测暂停后追加失败
- **THEN** 交付前分别为 `cancelled` 或 `interrupted`；交付后若追加成功则只发布一次已确定的终态，历史与投影一致。暂停期间不发布成功、消息或正式方案，仍保持同会话互斥
- **AND** 追加失败按原保存失败路径收尾，不发布成功或补写第二条终态；真实硬退出时只依据已确认的历史恢复

#### Scenario: Deliver late callbacks after close or deletion

- **WHEN** 父 Run 结束后新 Run 已开始，或会话已硬删除，此时旧文本、预览、工作笔记、进度、工具回执或子任务回调迟到
- **THEN** 旧 Run 不再发布终态或改变历史和执行资料；新 Run 不可读取旧委派报告，已删除会话、临时报告和待审信息不复活

### Requirement: Preserve execution choices across logical rounds and transport attempts

Harness SHALL 保留原有模型可见能力、发现时机、提示与预算、主工具顺序、子任务并发和不同通道的窗口规则。请求装配、传输尝试、逻辑轮、工具执行与提交 SHALL 分别计数。工程观测和对照脚本 MUST NOT 改变 Agent 的可选路径或变成 Writer MCP 写入条件。

#### Scenario: Choose either direct revision or investigation first

- **WHEN** 同一作者指令和有效修订下，Agent 分别直接调用已可见的定点修改工具，或先检索、重读、扩大范围后再改
- **THEN** 各自的工具可见性、已派发原文范围、请求配对、实际提交和回执符合各自原合同；短路径不增加规划或事先取证步骤，长路径不因重复取材被阻断

#### Scenario: Keep a retry in its original logical round

- **WHEN** 合法工具执行后下一请求发生符合原条件的连接补发，或同轮发生原有参数或输出恢复
- **THEN** 每次实际派发仍可区分，未执行的候选不生成回执，原工具不重做，不重复确认一次性交接效果；到达原窗口边界时仍按逻辑轮和各通道既有进展规则判断
