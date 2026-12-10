## ADDED Requirements

### Requirement: Preserve existing profile identity and provider grouping

Writer SHALL 按已保存记录解析配置 ID、供应商归属和接入类型。已归组记录 SHALL 显示在对应厂商列表，无组的旧自定义配置 SHALL 在「未分组」供编辑、删除，并可继续在 Harness 使用。编辑 SHALL 按原配置 ID 保存，分组取自原记录。打开应用与浏览厂商列表 SHALL 只读取已存记录。小说 Session 和书级偏好 SHALL 按原配置 ID 恢复选择，活动 Run SHALL 继续使用启动时解析的配置和思考映射。

#### Scenario: Restore an existing grouped profile after restart

- **WHEN** 作者重启应用并打开先前选中过一条已归组自定义 GenAI 配置的小说 Session
- **THEN** Session 按原 ID 恢复那条配置。设置在原厂商组加载同一条记录的名称、模型、地址、协议和手填额度，并可在相同来源继续使用已存凭据

#### Scenario: Keep a legacy ungrouped connection available

- **WHEN** Writer 加载带有旧版无组自定义配置的存储，作者在「未分组」编辑并保存该条记录
- **THEN** 配置继续使用原 ID 并显示在「未分组」，已有 Session 可恢复该 ID，相应协议继续使用适用的旧版能力规则

### Requirement: Dispatch mapped thinking options for provider-scoped custom profiles

对于已归入供应商组的自定义配置，Writer SHALL 使用同一能力规则决定 Harness 显示的选项、接受的 Run 选项及原生派发字段。匹配 SHALL 考虑明确选择的供应商组、模型 ID 和生效协议。完全匹配该组现有官方路由规则的自定义配置 SHALL 复用其已知静态思考映射，不采用官方在线声明或额度。Writer MUST NOT 因使用自定义地址而禁止以下兼容映射，也 MUST NOT 仅以供应商名或模型同名推广到未经确认的其他组合。下表两个组合 SHALL 另外提供「使用模型默认值」，明确选中它时不发思考字段，且不等于关闭思考。无已知映射的已归组配置 SHALL 只提供「使用模型默认值」。该规则 MUST NOT 改变配置的实际地址、协议、模型 ID、鉴权或供应商额度来源。

| 供应商组    | 模型 ID         | 生效协议  | 显式选项                                | 初始选中 | 请求字段与值                                                                      |
| ----------- | --------------- | --------- | --------------------------------------- | -------- | --------------------------------------------------------------------------------- |
| Codex       | `gpt-6.2-sol`   | Responses | `low`、`medium`、`high`、`xhigh`、`max` | `medium` | `reasoning.effort`，小写档位                                                      |
| Antigravity | `gemini-4-neon` | GenAI     | `low`、`medium`、`high`、`xhigh`        | `high`   | `generationConfig.thinkingConfig.thinkingLevel`，`LOW`、`MEDIUM`、`HIGH`、`XHIGH` |

Run SHALL 固定接受时的思考选项及映射，并将其用于主请求、正文直写、工具结果续接、读回、范围核验及符合既有资格的恢复和补派。发送端 SHALL 保持原生工具结果和思考接续片段的配对，MUST NOT 按用途或失败状态自动降档、关闭思考、重写路由或试探其他协议。请求预算、重试资格和恢复规则不变。Writer MUST NOT 把已知协议映射或连接探针报告为真实网关已采用该档位的证据。

#### Scenario: Send the chosen Codex effort through a custom Responses endpoint

- **WHEN** 作者在小说 Session 依次用 Codex 组的自定义 `gpt-6.2-sol` Responses 配置选择 `xhigh`、`max` 或「使用模型默认值」发送
- **THEN** 前两档的首请求和工具续接实际发送 `reasoning.effort` 为相应的小写值，选择「使用模型默认值」时省略该字段；每次都使用同一个配置地址和原有 Responses 协议

#### Scenario: Send the chosen Antigravity level in native GenAI requests

- **WHEN** 作者通过 Antigravity 组的自定义 `gemini-4-neon` GenAI 配置分别选择四个显式档位或「使用模型默认值」，并收到需要工具回传的原生流式响应
- **THEN** 首请求和工具续接的 `generationConfig.thinkingConfig.thinkingLevel` 分别是 `LOW`、`MEDIUM`、`HIGH`、`XHIGH`，保留原生签名、调用身份、路径前缀及输出额度，不附加 `thinkingBudget`；选择「使用模型默认值」时省略 `thinkingConfig`

#### Scenario: Do not send unconfirmed effort to a different model or protocol

- **WHEN** 作者选择已归组但模型、路由或协议不符合任何已知映射的配置
- **THEN** 界面只提供「使用模型默认值」，发送时省略思考控制字段

#### Scenario: Reject an out-of-range explicit effort before dispatch

- **WHEN** 运行请求为 Antigravity 的 `gemini-4-neon` GenAI 配置明确提交 `max` 等不可用的档位
- **THEN** 运行报告无效选择，不派发模型请求

#### Scenario: Reuse an exact official-route thinking mapping without changing custom limits

- **WHEN** 作者在 DeepSeek 组新建自定义接入，填写匹配既有规则的官方 Messages 地址和已知 `deepseek-flash` 模型 ID
- **THEN** Harness 复用相应静态思考档位及 Messages 映射，但额度仍来自该自定义配置的手填值或通用兜底，Writer 不查询官方目录

#### Scenario: Do not silently lower the selected effort after a rejection

- **WHEN** 自定义网关拒绝所选档位，或所选档位下的请求进入符合既有条件的恢复路径
- **THEN** 网关拒绝时 Writer 报告实际错误；只有符合现有规则时才补派。实际补派保持同一个档位和协议，不切换到模型默认值或较低档位

## MODIFIED Requirements

### Requirement: Multiple model profiles and protocol adapters

模型设置 SHALL 支持新增、编辑和保存多条具名配置。每条配置 SHALL 有名称、请求地址和手输的模型 ID，协议置于可展开区。使用已适配的 Ollama 本机接入的新建配置 SHALL 允许省略 API Key，其他新建配置 SHALL 要求 API Key。新建配置 SHALL 归属于作者打开表单时选中的内置供应商组，统一使用「新建」入口。「供应商」 SHALL 提供 DeepSeek、OpenAI API、Claude API、智谱 GLM、Kimi、Qwen、火山引擎（方舟）、Gemini、Ollama、Codex 和 Antigravity，并在供应商导航和对应的已保存配置中使用随应用打包的品牌标识。已保存配置 SHALL 可直接打开编辑。

统一新建表单 SHALL 预填厂商名称及目录中已有的默认请求地址和协议。名称、模型 ID、地址、API Key 和协议 SHALL 可编辑，模型 ID 与 API Key 初始为空。Codex 与 Antigravity 的默认协议分别为 Responses 和 GenAI，请求地址初始为空。表单 SHALL 可选择 OpenAI Chat Completions、OpenAI Responses、Anthropic Messages 和 Gemini 原生（GenAI）。

新建时 Writer SHALL 按所选组、规范化地址和生效协议判定接入类型。匹配同组已有内置预设配对或适配器明确支持的本机或官方入口时，SHALL 采用对应内置接入规则。其他组合 SHALL 保存为该组的自定义接入，使用本次提交的实际地址、模型、协议和适用凭据。供应商组 SHALL 独立于接入方式、请求地址及协议保存。应用 MUST NOT 自动把已有配置切换到 GenAI。应用 MUST NOT 代理拦截请求或提供账号登录、远程模型选择或用量展示。仅适用现有官方路由规则的内置接入才允许在保存时查询选定模型的能力。各协议 SHALL 支持流式文本、完整工具调用和结果回传，并提供不读取作品的连接测试。自定义配置的连接测试 MUST NOT 查询、验证或写回供应商额度，也不以手填额度为测试前提；仅用受限的探针请求分别验证普通文本和工具往返。配置密钥 SHALL 由应用侧单独保护，MUST NOT 出现在配置详情、工具环境、Session 历史、日志或仓库。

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

#### Scenario: Open the prefilled form for the current vendor

- **WHEN** 作者选择一个供应商并点击该组的「新建」
- **THEN** 表单按厂商目录预填可编辑的名称、请求地址和协议，模型 ID、API Key 和缺少预设的地址保持空白。打开、预填和返回只读取本地目录

#### Scenario: Save a changed preset address as a custom connection in the same group

- **WHEN** 作者在 DeepSeek 组点击「新建」，把预填的地址改成自选的 Messages 网关，并填写模型 ID、Key 和手填额度后保存
- **THEN** 保存的配置归属仍为 DeepSeek，接入类型为自定义。保存采用输入的网关地址、协议和额度，后续探针及运行使用该网关和对应凭据。保存只根据本地手填额度或通用兜底确定有效额度

#### Scenario: Use an official Anthropic base URL from Claude Code

- **WHEN** 配置填写已适配的 Claude、DeepSeek、智谱、Kimi、Qwen 或火山方舟官方 Messages 基础地址，且未显式选择 GenAI
- **THEN** 读取或保存时使用 Anthropic Messages，连接检测和运行都只追加一次 `/v1/messages`。Claude 和 DeepSeek 发送 `x-api-key`，智谱、Kimi、Qwen 和火山方舟的兼容入口使用 Bearer

#### Scenario: Preserve official OpenAI stateless reasoning in Responses

- **WHEN** 使用官方 OpenAI Responses，模型返回工具调用和推理状态
- **THEN** Writer 以无服务端存储模式请求加密推理内容，在同一运行的后续请求中回传相应原生状态

#### Scenario: Use a local Ollama profile without a credential

- **WHEN** 用户在 Ollama 组点击「新建」，使用预填的本机地址，填写已安装的模型 ID，留空 Key 保存后重新打开应用并发起请求
- **THEN** 配置可以加载和使用，按 Chat Completions 发送无鉴权请求，并在同一运行中回传收到的 `reasoning` 和工具结果。显式选择 Messages 时，本机入口使用 `/v1/messages`

#### Scenario: Return the Gemini tool call signature

- **WHEN** Gemini 的 OpenAI 兼容接口在流式工具调用中返回接续所需的签名
- **THEN** Writer 在同一轮运行的后续请求中为对应工具调用原样回传签名；签名仅保留在该运行的协议状态中

### Requirement: Global panel, directory-bound sessions and run options

应用 SHALL 只在小说编辑页提供「AI」侧栏入口和 `Ctrl+Alt+I`。侧栏顶部 SHALL 将历史、新建 `+` 和关闭控件放在右侧，并移除「本地协作」「Harness」标题及历史页内的重复新建按钮。侧栏及关闭控件 SHALL 提供使用「AI」命名的无障碍名称。

侧栏 SHALL 只查询、创建、切换和删除当前 `bookId` 对应的 Session，小说同名时按 ID 区分。打开侧栏时，SHALL 基于当前小说成功加载的完整会话列表判断是否为空。空历史 SHALL 直接显示「新会话」和输入区。已有历史且尚未选择视图时 SHALL 显示会话历史。关闭侧栏前正在查看的当前小说会话 SHALL 可在重新打开时恢复。历史搜索 SHALL 只按会话名称做归一化子串匹配，搜索框 SHALL 显示「按会话名称查找」。零匹配 SHALL 留在历史视图并显示「没有匹配的会话」。

打开空历史的侧栏和点击顶部 `+` SHALL 使用同一个新会话输入界面。提交首条消息时 SHALL 创建持久化 Session 并用其 ID 启动本轮。创建成功但启动被拒绝时 SHALL 保留输入、参考文件和已取得的会话 ID，允许向同一会话重试。小说 Session SHALL 固定绑定创建时的作品 ID，后台 SHALL 从当前书库解析该作品的实际工作目录。运行、工具和移入回收站时的运行清理 SHALL 使用同一个实际目录。普通目录 Session SHALL 固定绑定创建时的绝对目录。待删恢复和旧会话清理由会话生命周期规则处理。回收站中的小说 Session SHALL 保留历史，在发起运行时报告作品不可用；恢复小说后可按原 Session ID 重新打开会话，不自动发起运行。其余作品不可用的小说 Session SHALL 保留可读历史和既有缺失标记，并在发起运行时报告作品不可用。书库完成小说永久清理后 SHALL 移除该小说的会话。离开编辑页 SHALL 关闭侧栏，已开始的运行由后台继续持有。旧普通目录 Session SHALL 保留后端存储。标题 SHALL 源于该 Session 第一条已保存的非空作者消息，规整并限定显示长度，后续消息不改名。

发送前 SHALL 支持选择已配置模型、该配置适用的思考选项及参考文件。内置预设及已归组的自定义配置 SHALL 按已知模型、路由或协议能力展示可映射的选项。首次选择该配置或切换后原选项不适用时，SHALL 选择已声明的默认档位。能力未知或不可调节时，SHALL 只提供「使用模型默认值」，模型请求 SHALL 省略未经确认的思考控制字段；默认档位未知但有已确认档位时，SHALL 保留这些档位并初始选中「使用模型默认值」。未分组的非 GenAI 旧自定义配置 SHALL 沿用 `low`／`medium`／`high`、默认 `high` 及无法映射时的现有提示。未分组的 GenAI 旧配置 SHALL 继续使用模型默认值。已接受的 Run SHALL 固定所选模型配置、思考选项、能力映射、目录及附件。Harness SHALL 以同一个自然语言发送入口处理讨论和任务。界面及发送请求 MUST NOT 要求对话、单章、整书或继续工作流的模式参数。选中章节如传入，只作为该绑定作品的当前上下文。

#### Scenario: Open the Harness only for the current editor

- **WHEN** 用户在书库或设置页按快捷键，或从一本书的编辑页切到另一本同名小说的编辑页再打开侧栏
- **THEN** 书库和设置页都不打开侧栏，新侧栏仅使用当前小说的 Session，旧书的运行继续

#### Scenario: Open the sidebar while session history is loading

- **WHEN** 用户打开侧栏时，当前小说的首份会话快照尚未返回
- **THEN** 侧栏在等待时显示加载状态，收到快照后按完整会话列表打开历史或新会话，读取失败时显示错误

#### Scenario: Start typing in a novel with empty history

- **WHEN** 用户用「AI」或快捷键打开没有已保存会话的小说侧栏
- **THEN** 可直接看到「新会话」的输入区。作者可以主动浏览空历史。未发送便关闭和重新打开时，历史仍为空，重新打开后可直接输入。未配置模型时，输入区提供模型设置入口

#### Scenario: Create a session on its first send

- **WHEN** 用户在已有历史的小说中点击顶部 `+`，完成输入并发送首条消息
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

#### Scenario: Select a provider, effort and referenced file

- **WHEN** 用户在侧栏中用某条模型配置开始一轮，附加一份有效的本地文件，再在运行中切换页面和配置选择
- **THEN** 本轮只按发起时的配置、思考选项及其映射、工作目录和附件运行，后一轮才应用新选择。缺失的当次所选文件等既有选择错误仍在发送前报告；有效的本地文本仅超过内联正文大小时，作为引用接受，不因此拒绝发送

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

- **WHEN** 作者从支持 `max` 的配置切换到另一个只支持关闭和启用的模型，或切换到能力未知的已归组配置
- **THEN** 选择器更新为新配置可用的选项，同时选中已声明的默认项或「使用模型默认值」

### Requirement: Persist model limits while saving a global model profile

保存模型配置 SHALL 为本次表单解析生效额度并将配置原子持久化。仅 DeepSeek 内置接入且官方地址和协议匹配的配置 SHALL 在限定时间内在线查询。智谱内置接入使用 Chat 协议且地址与模型构成下列组合时，配置 SHALL 使用官方文档对应的本地兜底，按 `1,000,000` 上下文、`131,072` 最大输出、`provider-fallback` 来源和 `not_supported` 查询状态解析。

- 标准 Chat 地址 `https://open.bigmodel.cn/api/paas/v4` 适用于 `glm-5.2`、`glm-5.3`、`glm-5.3-flash`、`glm-5.3-flashx` 和 `glm-5.3-flashx-legal`。
- Coding Plan Chat 地址 `https://open.bigmodel.cn/api/coding/paas/v4` 适用于 `glm-5.4` 和 `glm-5.3-flash`。

不匹配的智谱地址、协议或模型组合 SHALL 使用通用兜底，包括标准 Chat 地址上的 `glm-5.4`。自定义配置和中转端点 MUST NOT 因同名模型使用这些官方额度。查询不得将凭据转发给不匹配的站点或跨源复用旧 Key，不发送作品、生成请求或原始供应商错误。供应商能力缺失、无效或查询失败 SHALL 保存当前配置适用的兜底并显示来源，不要求另行点击检测。凭据保护或配置写入失败仍不得报告保存成功。

不论是否已有供应商归属，自定义接入的新建和编辑表单 SHALL 在「高级选项」中提供可选的「上下文窗口」与「单次最大输出」字段，单位为 token。保存 MUST NOT 查询供应商能力。每项手填值 SHALL 独立保存与回显；每项留空或清空后保存 SHALL 分别使用通用兜底 `64,000` 与 `8,192`。设置页 SHALL 区分每项生效值来自手填还是默认。手填值须为正安全整数，合并后的最大输出须不超过上下文窗口；无效额度 SHALL 给出可定位的校验反馈且不修改原配置。旧自定义配置没有手填数据时 SHALL 直接使用通用兜底而无需重写。自定义配置按表单实际地址、协议和所填额度保存，已存归属用于定位厂商列表。随后启动的 Run SHALL 使用保存后解析的生效额度。

读取既有匹配的智谱配置 SHALL 使用当前本地额度，包括缺少能力字段或保存了旧通用兜底的配置。读取 SHALL 无须重写已保存配置。其他既有无能力字段的配置 SHALL 可用对应本地兜底加载。不在启动、建书或运行时自动查询。活动 Run SHALL 继续用启动时解析的配置。

#### Scenario: Save provider-declared limits without a second action

- **WHEN** 作者在 DeepSeek 组点击「新建」，使用预填的官方地址和 Messages 协议，填写模型 ID 和 Key 后点击「保存」，官方查询返回多条模型中的匹配条目及有效额度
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

### Requirement: Gemini native streaming for model profiles

模型配置显式选择 Gemini 原生（GenAI）时，设置页探针和 Harness SHALL 使用同一原生适配器，以配置地址及其原有路径前缀请求对应模型的 `streamGenerateContent` SSE 操作。应用 MUST NOT 替换配置地址的源或版本前缀、自动回退到其他协议或自动尝试其他鉴权方式。请求 SHALL 使用适用的原生鉴权头，Key MUST NOT 进入 URL，且 MUST NOT 随请求重定向转发。

在 Harness Run 具有已知 GenAI 映射且选中明确档位时，适配器 SHALL 把映射值放进 `generationConfig.thinkingConfig.thinkingLevel`，保留现有的 `generationConfig.maxOutputTokens`，MUST NOT 同时发送 `thinkingBudget` 或其他协议的档位字段。选择模型默认值或没有可确认的映射时 SHALL 省略 `thinkingConfig`。设置页探针 SHALL 保留原思考策略，不以探针成功推断网关接受该档位。

适配器 SHALL 流式输出用户可见文本，消费完整的原生工具调用，并以 `functionResponse` 回传结果。模型返回需要接续的 `thoughtSignature` 时，应用 SHALL 在同一 Run 的后续请求中按原顺序回传携带签名的原始片段，不得改写签名或跨片段合并。服务端提供的原生调用 ID SHALL 与对应工具结果配对；没有原生 ID 时，应用 SHALL 仍能将结果对应到原始调用顺序，且不伪造远端 ID。原生接续状态 MUST NOT 进入持久化 Session 历史或日志。

#### Scenario: Save and reload a custom GenAI profile

- **WHEN** 作者在供应商组内点击「新建」，选择 GenAI 并手动填写模型 ID 和自定义请求地址，保存后重新打开应用
- **THEN** 表单和 Harness 都读取 GenAI 协议，保留原地址、模型 ID、供应商归属和手填额度，且不自动查询模型列表或额度，也不改动其他配置

#### Scenario: Explicitly select GenAI for a built-in vendor

- **WHEN** 作者在内置厂商组点击「新建」，显式选择 GenAI 并填写支持原生操作的地址，保存后重新打开
- **THEN** 应用保存所选厂商组和 GenAI 协议，用表单提交的基础地址派发原生请求，以该实际接入类型解析额度。下次在该组新建时读取厂商目录所定义的默认值

#### Scenario: Use an existing profile with only the protocol changed

- **WHEN** 作者打开已有自定义配置，仅把协议切换到 GenAI，保持地址、模型、Key 和额度不变，在保存前点击「测试连接」
- **THEN** 探针使用该表单的新协议、原地址（包括 `/v1` 等配置前缀）、原模型和同源已存 Key，只发送受限的原生文本与工具探针，不读取作品、查询额度或保存配置；文本与工具往返的结果分别可见

#### Scenario: Replay native signed parts and parallel tool responses

- **WHEN** GenAI SSE 分块返回可见文本和多条工具调用，部分原始片段带有签名，且至少两个工具调用的名称相同
- **THEN** 文本逐段显示，工具调用收齐后执行；后续原生请求保留签名所在片段及其顺序，并按原调用顺序回传对应的函数结果，模型可以继续输出文本

#### Scenario: Distinguish GenAI tool failure from connectivity

- **WHEN** 原生文本探针成功，但原生工具调用或结果回传失败
- **THEN** 设置页报告文本连接成功、工具往返未通过，且不切换协议、地址或鉴权方式重试，也不把探针结果当作额度验证
