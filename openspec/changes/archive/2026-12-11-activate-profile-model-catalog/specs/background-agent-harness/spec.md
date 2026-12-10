## ADDED Requirements

### Requirement: Activate a single connection for model requests

模型设置 SHALL 在已保存的接入配置上提供「启用」操作，并明确标出当前「使用中」的配置。整个应用同一时刻至多一条配置启用，不按客户端分类分别启用。启用状态 SHALL 保存；切换成功后所有书的会话只提供该配置保存的模型行，不用重启。启用不修改配置内容、不查询供应商；新增或编辑配置本身不切换启用状态。

后台 SHALL 以启用配置与指定模型行的双 ID 解析新的小说会话 Run。若提交目标已停用、删除或不属于当前启用配置，或提交的思考项不在该行可用选项中，SHALL 拒绝启动且不派发模型请求；MUST NOT 自动换成另一条接入、同名模型或模型首项。在途 Run 不受启用或模型列表修改影响。设置页连接测试不受启用限制。

#### Scenario: Enable another profile without restarting

- **WHEN** 设置中已有两条配置，作者启用 B 并重启应用
- **THEN** B 是唯一显示「使用中」的配置，会话立即且在重启后仍只列出 B 的请求模型；设置可继续编辑和测试 A

#### Scenario: Reject a stale target after an activation change

- **WHEN** 一条消息的提交仍引用 A 的模型，而 worker 接受 Run 前已启用 B，即使 B 中有相同请求名
- **THEN** 不使用 A 或 B 派发此请求；侧栏报告启动失败、保留内容和附件，已启动的其他 Run 不切换模型

### Requirement: Edit a manual model catalog for every connection

各客户端和既有未归类配置的新建及编辑页 SHALL 共用紧凑模型表。常规窗口宽度每模型 SHALL 占一行，窄窗口可折行；包含非空「请求模型」、可选「上下文窗口」「单次最大输出」、思考等级多选下拉和行操作。作者 SHALL 能手填、编辑、测试和移除模型行。列表顺序 SHALL 保存并用于会话默认项；同配置内请求名不得重复，跨配置可同名，列表可为空。会话和实际请求 SHALL 使用该行的请求模型与所属接入。修改额度或档位不改变行 ID；替换为不同请求模型时 SHALL 保留行位置并赋予新行 ID，不继承旧模型的额度覆盖、能力、档位或后台偏好。

新行首次匹配到已知非关闭档位时 SHALL 预选这些档位，不覆盖作者后来设置的集合。作者 SHALL 可勾选档位并设置集合内的首选档或「自动」；若取消勾选首选档则回到自动。会话 SHALL 只提供该行已勾选且仍有效的显式档；自动优先选择集合内的非关闭推荐档，其次是集合首档。无有效勾选档时不增加显式选择，显示适用的自动／模型默认状态；后端仍按已知开启规则派发，而不是把「自动」当成关闭。设置和会话 MUST NOT 暴露思考开关、关闭档或其等效选项。修改不影响其他行。未知组合不得发送未确认的字段和值。

#### Scenario: Select only the options saved for the chosen model

- **WHEN** 作者在支持多个已知档位的模型行只勾选 `low` 与 `max`，并在同一配置添加另一条仅支持开关的模型
- **THEN** 第一条只出现两个已勾选的等级，按其首选档或自动规则初始化；第二条无开关或显式等级，后端派发其适用的开启字段，不继承第一条的档位

#### Scenario: Use model defaults for an unconfirmed capability

- **WHEN** 当前启用配置的请求模型无法确认任何思考映射
- **THEN** 该模型仍能选用，会话只显示「使用模型默认值」，请求省略未确认的思考控制字段，不声称已经启用思考

### Requirement: Discover models for the current profile draft on demand

新建和编辑接入时，作者 SHALL 可用当前表单的请求地址、协议和适用 Key 点击「选择模型」或刷新，且不必先填模型、保存或启用配置。目录 SHALL 支持搜索、多选并追加到草稿；已添加项 SHALL 去重，未返回的手填项不得因刷新被删除。每一行的请求模型 SHALL 可从同一目录单选替换，也可直接输入。目录结果 SHALL 展示已知上下文、最大输出、可映射思考档及来源；缺失、通用兜底和原厂参考值 SHALL 区分展示，MUST NOT 冒充当前网关声明或连接验证。手填额度和已配置档位不被刷新覆盖。

发现 SHALL 由应用后端以有界的只读请求按生效协议访问当前接入的目录；仅允许适用的同源路径，使用协议正确的鉴权，MUST NOT 追随重定向或把已存 Key 用到不同源。更改草稿地址、协议或 Key，或关闭草稿后，之前的目录结果和迟到响应 MUST NOT 应用。发现 MUST NOT 保存或启用接入、读取稿件、进行生成或工具探针。公共目录的数据补充 SHALL 与接入查询分开，不发送 Key、私有地址、模型清单或作品。认证失败、超时、无目录和无网络时 SHALL 保留手填和现有草稿，且错误不得带出凭据或原始供应商响应。

#### Scenario: Add multiple models and replace one from the same results

- **WHEN** 作者在未保存的有效草稿内点击选择，在返回目录中确认添加两个模型，再从某行选择器换成第三个模型
- **THEN** 目录显示模型及有来源的可用数据，两个选择按序加入；替换保留位置但清除上一模型的专属设置并重算新模型能力。其他行不变，取消编辑不修改已存配置

#### Scenario: Ignore stale discovery and keep manual entry available

- **WHEN** 作者用已存 Key 发起发现，在返回前更换协议、凭据或改到另一来源，或者新目录查询失败
- **THEN** 旧响应不进入当前草稿；跨源查询未显式提供新 Key 时不派发；手填和已配置模型仍可编辑，现有接入和启用状态不变

#### Scenario: Keep discovery separate from ordinary use

- **WHEN** 作者打开配置页、编辑模型、切换启用接入、进入会话或按原有方式进行连接测试
- **THEN** 不自动拉取模型目录，测试仅针对指定模型，已知本地能力和模型手填可用；既有官方 DeepSeek 保存查询仍按原规则执行

### Requirement: Keep the composer usable without a configured model

没有启用接入、或启用接入没有模型时，输入框下方的「模型」和「思考等级」 SHALL 显示可识别为不可操作的图标并提供无障碍名称，不提供可展开的下拉。输入框 SHALL 继续可编辑；单纯打开会话时 MUST NOT 弹窗或显示要求作者设置的告警。

存在非空正文且其他提交条件正常时，点击发送或按未修饰 Enter SHALL 在输入框上方显示本地化告警。未启用时提示先在设置中启用模型配置，已启用但无模型行时提示先在当前配置中添加模型。提交 MUST NOT 创建 Session、附加消息、发起请求或清空草稿与附件。配置恢复可用后 SHALL 清除该告警并允许发送同一草稿。加载或读取错误不得被误报为未配置。

#### Scenario: Warn only after attempting to send without an active connection

- **WHEN** 作者在从未配置或有多条但均未启用的状态打开会话、输入文字，再按 Enter 或点击发送
- **THEN** 打开和输入时不告警；原两个选择器位置显示禁用图标；两种提交方式都在输入框上方提示启用配置，不创建会话、不触发请求且保留草稿与附件

#### Scenario: Distinguish an enabled connection with no models

- **WHEN** 作者启用空模型列表的配置，或删除当前接入下最后一个模型，并尝试发送非空消息
- **THEN** 接入仍显示「使用中」，输入框上方提示添加模型。加回有效模型后控件和发送恢复可用，同一草稿可继续提交

## MODIFIED Requirements

### Requirement: Multiple model profiles and protocol adapters

模型设置 SHALL 支持新增、编辑和保存多条具名配置。客户端内的新增入口 SHALL 提供「自定义配置」，共用名称、可选备注和网站、请求地址、API Key、高级区协议及有序的模型列表；不设配置级模型 ID。已适配的 Ollama 本机接入 SHALL 允许省略 API Key，其他新建配置 SHALL 要求 Key。新建归入打开表单的客户端，已有配置可直接编辑。

左栏 SHALL 按参考 CC Switch 客户端目录的默认顺序提供 Claude Code、Claude Desktop、Codex、Gemini CLI、Grok Build、OpenCode、OpenClaw、Hermes、Pi、MiniMax Code、Kimi Code、DeepSeek Harness、Antigravity、Oh My Pi、Copilot CLI、WorkBuddy、CodeBuddy、ZCode、Qoder CLI。各类别 SHALL 复用 CC Switch 左栏对应的客户端 Logo 并随 Writer 本地打包；Claude Code 与 Claude Desktop SHALL 保留可见区分。图标 SHALL 在两种主题下可辨识，不依赖网络或参考检出目录，且分类名称对辅助技术可用。旧上游供应商不再作为常驻导航项。

自定义表单 SHALL 从空地址、Key 和模型列表开始，可按客户端预选协议，例如 Codex 的 Responses、Claude Code 的 Messages、Antigravity 的 GenAI；作者始终可选 OpenAI Chat Completions、OpenAI Responses、Anthropic Messages 和 Gemini 原生（GenAI）。客户端分类 SHALL 独立于接入标识、请求地址与协议保存。新建时按规范化地址和生效协议选择匹配的现有适配器及本机／官方特殊规则；已有记录不因分类变化更改接入身份、地址、协议或鉴权。应用 MUST NOT 代理拦截请求或提供外部客户端安装、账号登录、聚合或用量展示。除显式发现入口外，仅适用现有官方路由规则的内置接入允许在保存时查询已有模型的能力。各协议 SHALL 支持流式文本、完整工具调用和结果回传，并提供不读取作品的连接测试。自定义接入的测试不查询或写回额度、不以手填额度为前提；仅用受限探针分别确认文本与工具往返。配置密钥 SHALL 由应用侧单独保护，不作为可读取的配置详情、工具环境、会话历史、日志或仓库内容。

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

#### Scenario: Open the custom form for the selected client

- **WHEN** 作者在离线时浏览客户端左栏并在其中一类点击「新增 → 自定义配置」
- **THEN** 图标和名称可正常显示；表单归属所选客户端，地址、Key 和模型列表为空，协议初值可改。打开、预填和返回不发网络请求

#### Scenario: Save a custom connection without routing by client name

- **WHEN** 作者在 Claude Code 类中选择自定义配置，明确填入兼容 Chat 的网关、协议、Key 和模型后保存
- **THEN** 分类为 Claude Code，后续仍向输入地址发 Chat 请求，不切到 Messages、Anthropic 官方地址或其他凭据

#### Scenario: Use an official Anthropic base URL from Claude Code

- **WHEN** 配置填写已适配的 Claude、DeepSeek、智谱、Kimi、Qwen 或火山方舟官方 Messages 基础地址，且未显式选择 GenAI
- **THEN** 读取或保存时使用 Anthropic Messages，连接检测和运行都只追加一次 `/v1/messages`。Claude 和 DeepSeek 发送 `x-api-key`，智谱、Kimi、Qwen 和火山方舟的兼容入口使用 Bearer

#### Scenario: Preserve official OpenAI stateless reasoning in Responses

- **WHEN** 使用官方 OpenAI Responses，模型返回工具调用和推理状态
- **THEN** Writer 以无服务端存储模式请求加密推理内容，在同一运行的后续请求中回传相应原生状态

#### Scenario: Use a local Ollama profile without a credential

- **WHEN** 用户从任一客户端类新建自定义配置，填写已适配的 Ollama 本机地址和已安装模型，留空 Key 保存并启用后重新打开应用并发起请求
- **THEN** 配置可以加载和使用，按 Chat Completions 发送无鉴权请求，并在同一运行中回传收到的 `reasoning` 和工具结果。显式选择 Messages 时，本机入口使用 `/v1/messages`

#### Scenario: Return the Gemini tool call signature

- **WHEN** Gemini 的 OpenAI 兼容接口在流式工具调用中返回接续所需的签名
- **THEN** Writer 在同一轮运行的后续请求中为对应工具调用原样回传签名；签名仅保留在该运行的协议状态中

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

### Requirement: Remember the selected model configuration for each novel session

AI 侧栏 SHALL 在本机按 `bookId`、`sessionId` 和接入记住所选模型行。作者切换下拉时 SHALL 立即记录所选接入和模型行，并更新该书在该接入下最近一次明确选中的模型；不要求发送消息。模型按配置 ID 与模型行 ID 匹配，不按请求模型同名匹配。重新进入编辑页并打开会话、切换会话或重启应用后，侧栏 SHALL 恢复当前启用配置中该会话仍有效的模型。

没有有效会话记录的已保存会话和新会话草稿 SHALL 优先使用该书在当前启用配置下最近一次仍可用的明确模型选择，其次使用该配置的第一条模型。无可用项时按输入区禁用状态处理。加载、切换或删除后显示的回退值 MUST NOT 覆盖已记住的明确选择，也不得作为后台模型选择。

首次发送创建 Session 并取得 ID 时，侧栏 SHALL 把草稿使用的模型关联到新会话，即使该选择来自默认值。创建期间在同一接入发生的较新改选 SHALL 成为新会话的下拉偏好。本轮按提交瞬间的目标启动；若目标在接受时已不可用，SHALL 报告失败，不用新的选择替代。

#### Scenario: Restore a selection after returning to the library without sending

- **WHEN** 用户打开已有会话并改选一个非首项模型，未发送就回书库，随后重新进入同一本书并从历史打开同一会话
- **THEN** 下拉选中刚才记住的模型，下一次发送采用该模型

#### Scenario: Recover distinct selections in separate sessions and novels

- **WHEN** 用户在同一本小说的两个会话中分别选用当前接入的两个模型，并在同一本书的会话之间以及同名小说之间切换
- **THEN** 两个会话按各自的模型行 ID 恢复，同名小说的偏好也各自独立，重启应用后仍能恢复

#### Scenario: Carry a draft selection to its first persisted session

- **WHEN** 新会话草稿使用该书最近选中的有效模型，或没有记忆时使用首个模型，首次发送时成功取得会话 ID
- **THEN** 新会话记住草稿模型，之后打开该会话仍选中它；首轮启动被拒绝时，在同一会话重试仍可使用已记录的选择

#### Scenario: Preserve the next selection while creating a new session

- **WHEN** 用户提交新会话的首条消息后，在会话创建返回之前改选同一接入的另一模型
- **THEN** 首条消息使用提交时的可用模型，新会话的下拉和下一次发送使用较新的选择

#### Scenario: Resolve unavailable and missing preferences

- **WHEN** 当前会话的记忆模型不属于当前启用配置、已删除，或当前会话尚无选择记录
- **THEN** 侧栏先尝试该书在当前接入的有效偏好，再尝试当前模型列表首项；保留已有明确记忆。当前没有可用模型时显示禁用控件

#### Scenario: Switch active connections with a common request model name

- **WHEN** 作者在接入 A 的会话中记住某一模型，启用同名模型所在的接入 B 且该书在 B 无选择，再切回 A
- **THEN** 切到 B 后只显示 B 的模型且默认用 B 首项，不因同名恢复 A 的模型；切回 A 后原会话选择恢复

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

- **WHEN** 作者在某客户端的新建表单输入已适配的官方 DeepSeek 地址、Messages 协议和 Key，添加多行模型后保存，待一次官方查询返回匹配条目及有效额度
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

- **WHEN** 作者在客户端分类内新建并选择 GenAI、添加请求模型并填写自定义请求地址，保存并启用后重新打开应用
- **THEN** 表单和 Harness 都读取 GenAI 协议，保留原地址、模型 ID、客户端分类和手填额度，且不自动查询模型列表或额度，也不改动其他配置

#### Scenario: Explicitly select GenAI for a built-in vendor

- **WHEN** 作者在默认协议不是 GenAI 的客户端类新建，显式选择 GenAI 并填写支持原生操作的地址，保存后重新打开
- **THEN** 应用保留客户端归属和 GenAI 协议，以表单的基础地址派发原生请求。下次新建的初值不依赖上一条配置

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

Writer SHALL 保留旧记录的配置 ID、模型行 ID、实际接入身份、请求地址、协议和适用凭据。已有明确对应关系的归入匹配客户端；无法安全确认归属的 SHALL 在「已有配置」仍可访问、编辑、启用、删除或重新归类。分类变化 MUST NOT 改变路由、鉴权、行身份或启用状态，不按名称或同名模型合并记录。普通浏览不联网。旧单模型记录逐配置映射为确定性模型行；Session 与书级偏好仍按双 ID 恢复当前启用接入内的模型。活动 Run 保持启动快照。

#### Scenario: Restore an existing grouped profile after restart

- **WHEN** 用受控记录模拟原 Codex、已识别的 DeepSeek Messages、原 Antigravity 三条配置，升级后重启并打开先前选中了启用接入的小说 Session
- **THEN** 三条记录分别出现在 Codex、Claude Code、Antigravity；Session 仍选中原模型行，设置保留原地址、协议、额度和加密凭据，不用配置名称作为迁移键

#### Scenario: Keep a legacy ungrouped connection available

- **WHEN** Writer 加载无法确定客户端归属的旧配置，作者从「已有配置」把它重新归类后保存
- **THEN** 原记录不被隐藏或删除；改分类后仍可用原 ID 恢复同一模型，并使用相同协议、能力和 Key 规则，不发生隐式启用或请求

### Requirement: Dispatch mapped thinking options for provider-scoped custom profiles

自定义配置的设置、Harness 和 Run SHALL 共享同一候选与派发规则，考虑已识别的兼容方式、实际地址、模型 ID 和生效协议。完全匹配原官方思考规则的自定义接入 SHALL 可使用静态映射，不因此获得官方保存查询权限或官方额度。以下受支持组合无需联网发现；客户端标签或目录同名不得把映射推广到其他协议。公开元数据或路由声明只能补全已有兼容方式中的字段及档位，不能定义新映射。作者 SHALL 可为未收录模型明确声明 Writer 已实现的协议兼容方式和相应白名单内的非关闭档位；声明应有明显的手动来源标记，不宣称模型或网关已验证。声明与该模型和路由绑定；地址、协议、模型变化时不得沿用失效声明。无匹配或声明时使用上游默认，不发送未经确认的字段。

| 示例配置所在客户端 | 模型 ID                      | 生效协议  | 显式选项                                | 已知默认档 | 请求字段与值                                                                      |
| ------------------ | ---------------------------- | --------- | --------------------------------------- | ---------- | --------------------------------------------------------------------------------- |
| Codex              | `gpt-6.1-sol`、`gpt-6.2-sol` | Responses | `low`、`medium`、`high`、`xhigh`、`max` | `medium`   | `reasoning.effort`，小写档位                                                      |
| Antigravity        | `gemini-4-neon`              | GenAI     | `low`、`medium`、`high`、`xhigh`        | `high`     | `generationConfig.thinkingConfig.thinkingLevel`，`LOW`、`MEDIUM`、`HIGH`、`XHIGH` |

Run SHALL 固定接受时的思考选项及映射，并将其用于主请求、正文直写、工具结果续接、读回、范围核验及符合既有资格的恢复和补派。发送端 SHALL 保持原生工具结果和思考接续片段的配对，MUST NOT 按用途或失败状态自动降档、关闭思考、重写路由或试探其他协议。请求预算、重试资格和恢复规则不变。Writer MUST NOT 把已知协议映射或连接探针报告为真实网关已采用该档位的证据。

#### Scenario: Send the chosen Codex effort through a custom Responses endpoint

- **WHEN** 作者在 Codex Responses 配置手填 `gpt-6.1-sol` 或 `gpt-6.2-sol`，不拉取目录，配置 `medium`、`xhigh`、`max` 后启用，在小说 Session 分别使用自动默认档或手选档发送
- **THEN** 无需发现即可勾选这三档；首请求和工具续接实际发送对应的小写 `reasoning.effort`，自动选已勾选的推荐 `medium`，并继续使用原配置地址和 Responses 协议

#### Scenario: Send the chosen Antigravity level in native GenAI requests

- **WHEN** 作者在 Antigravity 的 `gemini-4-neon` GenAI 模型行勾选四个档位并逐一选择发送，收到需要工具回传的原生流式响应
- **THEN** 首请求和工具续接的 `generationConfig.thinkingConfig.thinkingLevel` 分别是 `LOW`、`MEDIUM`、`HIGH`、`XHIGH`，保留原生签名、调用身份、路径前缀及输出额度，不附加 `thinkingBudget`

#### Scenario: Do not send unconfirmed effort to a different model or protocol

- **WHEN** 作者选择模型、路由或协议不符合任何已知映射的配置，且未明确提供适用的兼容声明
- **THEN** 界面只提供「使用模型默认值」，发送时省略思考控制字段

#### Scenario: Reject an out-of-range explicit effort before dispatch

- **WHEN** 运行请求为 Antigravity 的 `gemini-4-neon` GenAI 配置明确提交 `max` 等不可用的档位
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
