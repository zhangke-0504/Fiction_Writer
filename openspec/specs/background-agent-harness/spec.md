# Background Agent Harness Specification

## Purpose

规范本地桌面 Harness 的模型配置、协议适配、会话生命周期、异步任务及文件反馈。小说和普通工作目录共用运行能力，界面切换不会中断任务。

## Requirements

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

- **WHEN** 用户编辑现有配置或填写新配置，并在保存前点击「测试连接」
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

### Requirement: Hard-delete one saved model profile

应用 SHALL 按配置 ID 从本地持久化存储移除目标配置及其保存的加密 API Key，不保留软删除记录或撤销入口。删除 SHALL 保留其余配置及顺序；MUST NOT 请求供应商、移除会话或改写其历史。只有持久化成功后 SHALL 报告成功并更新配置列表。持久化失败时配置与其凭据 SHALL 仍可使用。

已启动的 Harness Run SHALL 继续使用启动时解析的配置。删除成功后的新请求 MUST NOT 解析或使用已删 ID。AI 侧栏 SHALL 继续按已有的会话模型回退规则展示可用配置，自动续写 SHALL 继续按小说最近会话的规则决定是否可用，不因删除自行换用全局默认模型。

#### Scenario: Remove only the requested profile and its credential

- **WHEN** 用户删除同一供应商的两条已保存配置中的一条，然后重启应用
- **THEN** 按各自 ID 区分配置；本地存储中不再有目标记录及其加密 Key，另一条仍可使用，已删除 ID 不能再用于发起请求

#### Scenario: Delete a profile used by a session or active run

- **WHEN** 用户删除被已有会话记住、且已启动的 Run 正在使用的配置
- **THEN** 会话历史保留，在途 Run 不因删除而停止；AI 侧栏后续不再列出该配置，并依现有规则选择可用项或显示无模型；自动续写不为已删配置发起请求，也不自动改用全局默认项

### Requirement: Global panel, directory-bound sessions and run options

应用 SHALL 只在小说编辑页提供「AI」侧栏入口和 `Ctrl+Alt+I`。侧栏顶部 SHALL 将历史、新建 `+` 和关闭控件放在右侧，并移除「本地协作」「Harness」标题及历史页内的重复新建按钮。侧栏及关闭控件 SHALL 提供使用「AI」命名的无障碍名称。

侧栏 SHALL 只查询、创建、切换和删除当前 `bookId` 对应的 Session，小说同名时按 ID 区分。打开侧栏时，SHALL 基于当前小说成功加载的完整会话列表判断是否为空。空历史 SHALL 直接显示「新会话」和输入区。已有历史且尚未选择视图时 SHALL 显示会话历史。关闭侧栏前正在查看的当前小说会话 SHALL 可在重新打开时恢复。历史搜索 SHALL 只按会话名称做归一化子串匹配，搜索框 SHALL 显示「按会话名称查找」。零匹配 SHALL 留在历史视图并显示「没有匹配的会话」。

打开空历史的侧栏和点击顶部 `+` SHALL 使用同一个新会话输入界面。提交首条消息时 SHALL 创建持久化 Session 并用其 ID 启动本轮。创建成功但启动被拒绝时 SHALL 保留输入、参考文件和已取得的会话 ID，允许向同一会话重试。小说 Session SHALL 固定绑定创建时的作品 ID，后台 SHALL 从当前书库解析该作品的实际工作目录。运行、工具和移入回收站时的运行清理 SHALL 使用同一个实际目录。普通目录 Session SHALL 固定绑定创建时的绝对目录。待删恢复和旧会话清理由会话生命周期规则处理。回收站中的小说 Session SHALL 保留历史，在发起运行时报告作品不可用；恢复小说后可按原 Session ID 重新打开会话，不自动发起运行。其余作品不可用的小说 Session SHALL 保留可读历史和既有缺失标记，并在发起运行时报告作品不可用。书库完成小说永久清理后 SHALL 移除该小说的会话。离开编辑页 SHALL 关闭侧栏，已开始的运行由后台继续持有。旧普通目录 Session SHALL 保留后端存储。标题 SHALL 源于该 Session 第一条已保存的非空作者消息，规整并限定显示长度，后续消息不改名。

发送前 SHALL 支持选择已配置模型、`low`／`medium`／`high` 思考等级及参考文件，默认 `high`。不能映射等级时 SHALL 明确显示采用模型默认值。本轮发送后模型、思考等级、目录及附件不因修改界面选项而改变。Harness SHALL 以同一个自然语言发送入口处理讨论和任务。界面及发送请求 MUST NOT 要求对话、单章、整书或继续工作流的模式参数。选中章节如传入，只作为该绑定作品的当前上下文。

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
- **THEN** 本轮只按发起时所选配置和工作目录运行，使用所附文件。后一轮才应用新选择，附件若缺失或超限应在发送前报告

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

### Requirement: General multi-step agent loop with local tools

后台 SHALL 支持不依赖小说结构的多步 Agent 循环，包含文件列表、文本搜索、文件读取、创建或覆盖、局部编辑、删除和命令执行。工具 SHALL 能在所选普通目录执行实际的文件和代码任务，而非只生成建议，不要求逐次审批或使用工具沙箱。命令须有工作目录、退出结果、超时、输出边界和取消；工具和模型错误 SHALL 产生可见结果而非无期限挂起。

#### Scenario: Edit and test code in an ordinary folder

- **WHEN** 用户选择没有任何小说元数据的本地示例代码目录并指示 Harness 修改一个文件并运行测试
- **THEN** 模型可经过搜索、读取、编辑和命令执行等多步工具往返，实际文件和测试结果反映这次任务

#### Scenario: A tool errors or a command hangs

- **WHEN** 命令超时或工具输入无效
- **THEN** 运行器生成可诊断的结果供模型或用户处理，不挂住界面和另一个工作区；达到运行边界时明确结束该轮

### Requirement: Discover and activate built-in writing skills on demand

对小说会话，后台 SHALL 向通用 Agent 提供内置 Skill 检索和按注册标识加载指令的工具。`skill_search` SHALL 基于已注册 Skill 的目录元数据返回与查询相关的候选及简要用途。`skill_load` SHALL 接受已知注册名直接加载，并只提供所选 Skill 的指令。模型 SHALL 能在同一 Run 内按需检索并选择 Skill，或直接加载已知 Skill，再依据后续模型请求收到的指令使用现有工具。

整书提示 SHALL 引导主 Agent 在需要且尚未收到整书指南时直接用注册名 `generate-novel` 加载，并沿用整书范围登记和目标激活流程。整书指南是否送达 SHALL 以加载结果实际随模型请求派发为准。检索排名、Skill 内容或附件 MUST NOT 自行授予写入权限或启动任务。整书请求 MUST NOT 通过专用任务模式、固定整书阶段机、特定提示词匹配或包装该阶段机的工具执行。

#### Scenario: A task discovers and uses a built-in skill in the same run

- **WHEN** 小说会话需要一项能力，主 Agent 先用 `skill_search` 查找适用的 Skill，再选择其中一项
- **THEN** 候选仅列出相关的已注册 Skill 和简要用途。同一 Agent Run 按已选注册名加载该 Skill，后续模型请求收到指令后，主 Agent 按现有规则使用小说工具。用户不需要选模式、手工指定 Skill 或审批每一步

#### Scenario: Load a known whole-book skill by registered name

- **WHEN** 用户要求生成一整本小说，本 Run 尚未收到整书指南，主 Agent 按 `generate-novel` 调用已声明的 `skill_load`
- **THEN** 即使没有先调用 `skill_search`，也能加载所选指南。指南实际随下一次模型请求派发后计为送达，并沿用符合条件的首次整书指南预算。主 Agent 继续通过现有范围和目标激活路径推进整书工作

#### Scenario: Unsupported skill names and ordinary directories do not trigger writing skills

- **WHEN** 模型申请加载未知 Skill 或提供任意文件路径，或者请求来自普通目录会话
- **THEN** 未注册 Skill 不会被读取或执行。普通目录仍可用通用工具处理本地任务，不注入小说 Skill 或工具

### Requirement: Background ownership and recoverable sessions

后台 SHALL 独立持有活跃运行与 Session，支持消息和运行状态流、历史持久化、在仍运行的应用内接回任务，以及重启后阅读历史。关闭面板、切换页面、切换 Session 或重载渲染界面 SHALL 不取消运行。每个绑定工作区最多一个活跃 Agent Run，整书任务使用同一运行和停止机制；应用完全退出或后台终止导致的未完成运行 SHALL 标为中断，不自动执行未确认完成的命令或文件写入。

#### Scenario: Navigate away while a novel task is running

- **WHEN** Agent 在小说 A 新增主体并开始续写一章，用户关闭 Harness、回书库新建小说 B，再返回小说 A
- **THEN** A 的 Session 是同一次运行，新主体在列表中，正在生成的章节可重新接上当下预览，并在完成后读取已保存正文

#### Scenario: Reconnect after missing events

- **WHEN** 渲染界面重载或事件游标落后于保留窗口
- **THEN** 界面从后台取得最新文档、消息、状态和活跃预览快照，再接后续更新，不重复应用旧事件或启动第二次任务

#### Scenario: Recover a missed file notification while the current view stays open

- **WHEN** 当前作品的文件变更通知未到达界面，而后续 Run 状态的事件序号显示有缺口
- **THEN** 系统重新读取当前作品和运行快照，不需要切页或重新聚焦即可看到落盘的变更

#### Scenario: A second task targets the same work directory

- **WHEN** 小说 A 已有活跃任务，用户从另一 Session 请求同一工作区的任务，再到另一个目录发起任务
- **THEN** 同工作区的请求被明确告知忙，另一个目录仍可运行，作者仍能使用书库及编辑器

#### Scenario: App restarts after interruption

- **WHEN** 应用在一次运行未完成时完全退出，随后重新启动
- **THEN** 可以重开已保存的 Session，运行显示中断，已提交的文件保留，未完成的工具操作不自行重放

### Requirement: Continue an active writing job across bounded execution windows

绑定作品的活跃写作任务 SHALL 在同一 Session、同一用户可见 Run 和同一工作区并发保护下跨多个有界执行窗口。每个执行窗口最多处理 200 轮。存在可核对的进展或针对同一目标的有效拆分，且下一步仍在当前作者指令和有效范围内时，Harness SHALL 保存继续所需的进度并自动接入下一窗口，无需作者再发消息。交接 SHALL 保留稳定的任务、会话和 Run 身份，从实际回执、当前稿件和可恢复进度建立有界上下文，跳过已完成且仍有效的动作。完整目标、作者限制和未满足的必要证据 SHALL 能跨窗口保留。重复无进展的请求 SHALL 有限停止。

窗口交接 SHALL 延续仍活跃的本次作者授权和当前有效范围，继续服从原有工具语义、取消、工作区占用和必要证据处理。历史消息、旧登记、摘要、模型候选和普通工具结果 MUST NOT 独立授权后续写入。用户停止 SHALL 同时停止在途工作和后续窗口，区分已提交稿件、已保留的私有写作进度和未保存预览。应用或后台退出后 SHALL 只有在作者于同一会话明确继续并核对当时的稿件和回执后才恢复。移入回收站 SHALL 停止在途工作和后续窗口并沿用主动停止的保留语义；作品恢复后仅在作者明确继续时按相同规则核对并继续。硬删除 Session 或永久清理作品 SHALL 清理关联的写作任务状态和私有产物，迟到的结果不能恢复已删除状态。任务结果和诊断 SHALL 使用现有运行状态与停止入口。

#### Scenario: Advance a writing job past the first execution window

- **WHEN** 长篇写作达到当前窗口边界，已有核对过的进度且还存在本次授权内可推进的工作
- **THEN** 后台同一 Session 和 Run 从已保存进度接入下一有界窗口，不要求另一条作者消息、不重放旧调用、不因更换窗口报告整项完成

#### Scenario: Reconcile the draft after stopping or restarting

- **WHEN** 作者停止或后台在窗口结束前退出，之后打开会话，并在另一例明确要求继续
- **THEN** 仅打开会话不会派发请求。明确继续时依据最新稿件、当前指令和有效进度恢复，保留人工变更并跳过仍有效的旧提交

#### Scenario: Delete a job while a window transition is pending

- **WHEN** 有在途模型请求或已准备后续窗口时硬删除会话或永久清理作品
- **THEN** 系统停止任务并移除关联状态和私有产物，待发窗口及迟到结果不创建新状态或提交

### Requirement: Committed change notifications and live chapter previews

应用 SHALL 将确认落盘的小说变更及时投影到资产列表及相关文档，并将写章的未提交增量正文明确标为生成预览。预览只出现在目标章的无冲突视图，成功校验并落盘后才成为原稿；失败、停止或提交前提不匹配 SHALL 不以预览覆盖磁盘。未保存的人工输入 SHALL 不被后台更新覆盖，也不会无提示保存到已经变更的文件上。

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

#### Scenario: Inspect successes and failures after restarting

- **WHEN** 工具写入成功、部分成功或执行失败后打开同一 Session
- **THEN** 历史文件中的确认状态、实际落盘的文档身份及版本能区分已写和未写操作，且没有自动重放

#### Scenario: A successful start receipt does not prove completion or persistence

- **WHEN** 主 Agent 启动一个稍后失败的子任务并等待，之后重开 Session
- **THEN** 只保留主调用的有限回执且没有业务提交；子任务说明、报告和往返未存入父会话，打开历史不重建或执行任务

### Requirement: Tool-scoped writing requests in a single Harness loop

绑定小说会话 SHALL 由同一个主 Agent 分析作者意图、选择 Skill、读取所需资料、提出本次创作安排并选择下一工具。系统 MUST NOT 根据作者措辞切换外层 System 的任务角色，不得引入专用 UI 模式、小说阶段机、可调用写作工具的生成子 Agent 或额外会话。主 Agent 显式调用的本 Run 只读委派不改变上述职责。工具前提不满足时 SHALL 把可定位结果交回同一 Agent，而不是自动调用其他生成工具；作者只讨论时不得调用用于写入的生成工具或写入作品。就绪采用可复用的书内规则，不新增必须经过的固定预检或补资料阶段；现稿无变化时，反馈 SHALL 足以引导 Agent 而不重复全库读取。Agent 仍可自行重查、选择另一个合法方案或请求澄清，不得以封禁正常重查、调大循环上限或放宽写权限掩盖错误。

主体、伏笔和章节生成工具 SHALL 在校验任务范围后，按工具和动作选择内置模板，从绑定作品取得本次资料，组装独立模型请求。生成请求 SHALL 使用本轮作者要求和有效的逐动作范围，包括适用的续接约束及经核对的同会话指代；主 Agent 的安排作为另标的提议，不独立授予权限或替代事实。工具请求 MUST NOT 继承完整的外层会话、外层 System 或通用工具。代码组装模板无需模型另写 System；定位证据确有需要时 SHALL 支持独立、有限的只读取材，结果仅用于该任务，不产生写入或额外 Agent 循环。

当作者要求创作一部由 N 章组成的故事且没有限定章节子集时，主 Agent SHALL 将完整 N 章作品视为交付目标，即使作者未使用“整书／完整小说”固定词；该意图 SHALL 经现有 `novel.register` 和整书目标激活路径表达。主 Agent MUST NOT 以逐章登记局部 `chapter.draft` 操作代替作者要求的完整多章交付。若作者明确只要求写指定章节、增加一章或续办局部事项，则 SHALL 继续使用局部范围。该语义 SHALL 由同一主 Agent 和既有范围核对处理，不新增自然语言预路由、Agent 回合或审批。

主 Agent 主动读取的资料按现有预算进入其上下文。工具 SHALL 只把有界的提交、缺项或冲突回执返回外层，不默认回传其 System、完整取材包或生成全文；主 Agent 可通过正常的作品读取工具进一步取用。取材与生成 SHALL 遵循发起 Run 的取消和作品绑定。

#### Scenario: Generate one subject without starting a book pipeline

- **WHEN** 在已有小说中仅要求为指定主体补说明，且已有足够资料
- **THEN** 主 Agent 可按需要读取和执行该主体工具；实际生成请求只有主体任务模板和此次资料，生成工具不启动伏笔、写章、取材子 Agent 或整书任务；回执不含完整说明或请求，之后仅在显式读取时取得保存内容

#### Scenario: A missing prerequisite returns control to the same Agent

- **WHEN** 一次写章工具发现本章的必需主体没有说明
- **THEN** 向当前 Agent 返回目标章和缺失主体，不自动发主体生成请求；仅在 Agent 根据作者允许的范围另行调用工具后才补资料，之后任何写章调用重新核对现稿

#### Scenario: Draft uses bounded readback without consuming the outer history budget

- **WHEN** 主 Agent 的简短安排指向早期原文，而默认取材不能定位该证据
- **THEN** 写章工具能在本次 Run 内进行有界的只读取材，正文请求使用经核对的结果；取材不启动独立 Agent，会话不自动接收选材请求和原文，普通目录会话不注册这些写作能力

#### Scenario: A short multi-chapter creation request preserves the whole-work intent

- **WHEN** 在绑定作品中作者本轮只说「生成10章内容」，且没有把交付限制到指定章节或局部增补
- **THEN** 同一主 Agent SHALL 检索／加载适用整书指导，并通过现有 `book_task_scope` 为完整十章作品登记 `novel.register`、随后激活完整有序目标；不得将其规划成十个局部章节任务或在整书目标前开始写作。显式「只写第十章」仍按局部路径处理

#### Scenario: An existing note and a genuine missing note lead to different next actions

- **WHEN** 本章缺项核对遇到已存在但目前没有可核验摘录的说明，或另一条说明确实为空
- **THEN** 回执分别指出真实原因及适用的下一步，不引导对非空说明调用 fill、不诱导通用写入绕过该章前提；主 Agent 可以在同一 Run 选择取一段已保存的证据、修正引用、补真正的空卡或改合法安排，不需要切换用户模式

### Requirement: A confirmed book edit proposal carries scoped intent across turns

在绑定作品的会话里，作者只要求讨论或查看修改建议时，主 Agent SHALL 可以查阅现稿并产出方案，不生成或修改作品文件。可执行的方案 SHALL 以有界范围与实际展示的回复、同一 Session 和作品关联。明确的「按这个来改」类确认 SHALL 承接该会话中有明确指向的上一份方案及本轮新增限制；不用逐项重述名称、ID、动作词或通过额外审批；确认的识别取决于本轮含义和可核验指向，不以示例措辞为命令语法。直接下达明确修改要求 SHALL 可直接选用现有工具，无须先提案。范围以作者要求为准，不得由未经确认的模型提案、工具参数、参考文件或其他会话自动取得，不得因概括许可而扩大到方案外。

直接执行或承接已确认方案时，有效范围 SHALL 包含以实际落盘正文校准本次新建资料中的相关剧情状态及计划。主 Agent 可按现有工具调用完成同步，续接时须核对原有效范围和成功回执并应用本轮限制。

#### Scenario: Review a proposal and then execute it in the same session

- **WHEN** 作者先问「你看看要改哪些内容」，随后在同一作品、同一会话回复「嗯，就按这个来改」确认刚展示的明确方案
- **THEN** 第一轮只展示方案、不改稿；第二轮由同一主 Agent 依据该方案选择执行工具，包括实际关联正文写入后对新建资料的必要同步，作者一句确认即可执行

#### Scenario: General agreement only applies to the clearly referenced proposal

- **WHEN** 作者紧接一个明确的可执行方案说「我允许你所有操作」，或在没有可确认的唯一方案时说同一句话
- **THEN** 前者只承接该方案且不扩大到无关资料或整章覆盖；后者不产生全局写权限。如范围有实质歧义，助手指出具体缺口而不是猜测写入

#### Scenario: A later restriction overrides a previously proposed edit

- **WHEN** 作者表示只看建议或明确不写某一类内容，或者工具试图使用已被替代的方案或另一作品／会话的记录
- **THEN** 不执行被限制或未被确认的作品修改；无需让作者为了普通直接指令先进入提案模式

### Requirement: Recover transient model connection failures before response headers

主 Agent 和写章正文请求遇到已分类的响应头前暂态连接故障时，Harness SHALL 在同一 Run 使用原模型和原出站请求补发，覆盖 Chat Completions、Messages、Responses 及其适用的供应商或兼容端点。暂态连接故障包括由稳定底层代码确认的暂态 DNS、底层建连超时及套接字中断，区别于证书、永久 DNS、未知连接原因和应用内部异常。Writer 自己的请求时限、作者取消、重定向、HTTP 状态响应、响应头后的流故障、输入超限、输出触限和坏工具参数 SHALL 由各自的路径处理。重定向 MUST 被拒绝。

同一主 Agent 逻辑轮或同一待写单元 SHALL 合计最多进行五次额外实际派发，计入首发至多六次。持续在响应头前发生符合条件的故障且时限和前提均有效时，SHALL 允许五次连接补发。已有的同轮或同单元恢复占用该总额，并继续受各自的资格及次数约束。连接补发耗尽 SHALL 结束受阻步骤。只有按现有工作流确定的新独立动作或新待写单元可以开始新的计数。边界按实际出站计算，尚在退避或派发前被取消、到期或阻塞的请求不扣派发次数。

补发 SHALL 使用可取消的有界退避，并遵守该出站请求首次派发的绝对截止时间和各次适用的阶段时限。补发复用首次实际派发的模型、有效上下文、工具定义、预算及原生工具结果配对，含首次派发携带的完整整书指引。已有工具交接的业务状态只更新一次；只有完整有效的回复才能产生新的工具执行。失败后 SHALL 报告终止原因并保留已核对进度。

#### Scenario: Apply five connection retries uniformly

- **WHEN** 主 Agent 使用任一支持协议遇到五次连续的已分类响应头前暂态故障，时限和前提允许第六次实际派发，随后返回完整有效响应
- **THEN** 同一 Run 和逻辑轮共派发六次，使用相同的模型和请求内容，只有成功响应的有效工具调用执行一次。若第六次也同类失败，则报告额度耗尽，保留既有提交

#### Scenario: Preserve the shared allowance across different failures

- **WHEN** 同一逻辑轮内连接补发、坏 JSON 或输出触限续接先后需要派发，或控制阶段的续接请求本身遇到响应头前故障
- **THEN** 每次实际派发使用同一总额，坏 JSON、输出触限或控制阶段中断仍合计最多发起一次同轮恢复。同一逻辑轮实际派发最多六次，成功工具只执行一次，已达次数边界时报告实际终态

#### Scenario: Stop at the applicable retry boundary

- **WHEN** 退避中取消、原绝对截止时间到达、响应头已到达后流中断，或请求遭遇证书错误、重定向拒绝、永久 DNS、未知连接原因或内部回调故障
- **THEN** 连接补发的新增派发数为零。终态保留实际阶段与原因，重定向目标的访问次数为零，已有结果保持可续接

### Requirement: Recover a malformed Messages tool batch before execution once

外层主 Agent 的 Messages 响应达到可接受的消息结束状态，但有工具参数不能解析为 JSON 且本轮没有工具执行时，系统 SHALL 拒绝整批；若同一逻辑轮尚有额外派发额度、且尚未按坏 JSON、明确输出触限或控制阶段中断续接，SHALL 在同一 Run、同一逻辑轮从最后的合法上下文重取一次。坏 JSON 重取、输出触限与控制阶段续接共享一次机会；实际派发计入本轮额外派发总额。该请求若在响应头前发生符合条件的暂态连接故障，按连接规则使用本轮剩余额度。不得猜补参数、部分执行坏批次、回传损坏原生块或重做先前工具动作；失败尝试的临时流式文字不得进入后续请求或持久对话。重取成功按既有校验执行，取消则终止，重取仍失败 SHALL 报告可定位的原因与已保留进度，不自动重开全书。断流、输出触限、鉴权失败和合法 JSON 的 Schema 错误不适用本规则；保留现有上下文预算、取消与往返上限。

#### Scenario: A completed Messages response contains invalid tool JSON

- **WHEN** 外层 Messages 响应已结束，同批含不可解析及原本可解析的工具参数，重取返回合法且通过校验的调用
- **THEN** 初次批次执行和提交数均为零，重取以新请求标识属于同一运行和同一逻辑轮，只有重取后的有效调用执行一次；先前有效回执与文档不被重放，用户不需要发送「继续」

#### Scenario: The single retry also fails or the author stops the run

- **WHEN** 已经重取一次仍未取得合法参数，或作者在重取前／中点击停止
- **THEN** 恢复在达到续接上限或收到取消时结束。坏批次执行数为零，保留原有提交和可核对的进度，并区分失败与取消

#### Scenario: Other model or tool failures do not trigger this recovery

- **WHEN** 响应没有结束、报告长度触限、HTTP 鉴权失败，或工具参数是合法 JSON 但不符合工具 Schema
- **THEN** 沿用各自的诊断和处理路径（明确输出触限按独立的有限续接规则评估），不用本规则掩盖异常或重复请求

### Requirement: Harness composer supports Enter to send and Shift Enter for newline

当焦点在 Harness 消息输入框且当前可发送时，未修饰的 Enter SHALL 通过现有表单提交一次消息；Shift+Enter SHALL 在光标／选区位置换行且不发送。按钮与键盘 SHALL 使用相同的校验和提交逻辑，并保留原有模型、思考档位、附件、会话和所选章；发送失败保留输入及附件。键盘不得绕过无模型、工作区不可用、空白、运行中和提交中的限制，不得触发停止或改变其他编辑器的 Enter 行为。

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

保存模型配置 SHALL 为本次表单中的地址、协议和模型解析能力，校验数值后与配置原子持久化。只有匹配的官方 DeepSeek 端点 SHALL 在限定时间内在线查询。智谱供应商 ID 和 Chat 协议匹配且地址与模型构成下列组合时，配置 SHALL 使用官方文档对应的本地兜底，按 `1,000,000` 上下文、`131,072` 最大输出、`provider-fallback` 来源和 `not_supported` 查询状态解析。

- 标准 Chat 地址 `https://open.bigmodel.cn/api/paas/v4` 适用于 `glm-5.2`、`glm-5.3`、`glm-5.3-flash`、`glm-5.3-flashx` 和 `glm-5.3-flashx-legal`。
- Coding Plan Chat 地址 `https://open.bigmodel.cn/api/coding/paas/v4` 适用于 `glm-5.4` 和 `glm-5.3-flash`。

不匹配的智谱地址、协议或模型组合 SHALL 使用通用兜底，包括标准 Chat 地址上的 `glm-5.4`。自定义配置和中转端点 MUST NOT 因同名模型使用这些官方额度。查询不得将凭据转发给不匹配的站点或跨源复用旧 Key，不发送作品、生成请求或原始供应商错误。能力缺失、无效或查询失败 SHALL 保存当前配置适用的兜底并显示来源，不要求另行点击检测。凭据保护或配置写入失败仍不得报告保存成功。

读取既有匹配的智谱配置 SHALL 使用当前本地额度，包括缺少能力字段或保存了旧通用兜底的配置。读取 SHALL 无须重写已保存配置。其他既有无能力字段的配置 SHALL 可用对应本地兜底加载。不在启动、建书或运行时自动查询。活动 Run SHALL 继续用启动时解析的配置。

#### Scenario: Save provider-declared limits without a second action

- **WHEN** 已选 DeepSeek 且地址与协议匹配，用户手填模型 ID 并点「保存」，官方查询返回多条模型中的匹配条目及有效额度
- **THEN** 配置保存该模型的上下文窗口、最大输出及供应商来源并在设置页显示，不使用列表第一项替代、不生成正文、不额外要求测试连接

#### Scenario: Resolve documented limits locally for official Zhipu Chat profiles

- **WHEN** 读取或保存官方智谱 Chat 配置，分别检查标准 Chat 的五个匹配型号与 Coding Plan Chat 的 `glm-5.4`、`glm-5.3-flash`。对照包括标准 Chat 的 `glm-5.4`、Coding Plan Chat 的 `glm-5.3-flashx-legal`、其他地址和协议、自定义配置及中转端点
- **THEN** 匹配配置使用 `1,000,000` 上下文和 `131,072` 最大输出，记录现有 `provider-fallback` 来源和 `not_supported` 查询状态，不发起能力查询。匹配旧配置读取时直接使用当前本地值，原配置文件无需重写。对照配置使用通用兜底

#### Scenario: Save with the appropriate fallback when capability discovery fails

- **WHEN** 已知官方 DeepSeek 模型查询超时、失败或返回不合法额度，或者配置是未识别的官方模型/自定义端点
- **THEN** 前者按适用的 DeepSeek 兜底 `1,048,576` 上下文和 `393,216` 最大输出保存。后者按通用兜底 `64,000` 和 `8,192` 保存。两者均标明降级，不宣称已测通写作请求

#### Scenario: Do not query official capabilities with a gateway credential

- **WHEN** 地址是中转网关、伪似官方域名，或其他与所选协议不匹配的路径，即使模型 ID 与已适配的官方模型相同
- **THEN** Writer 不向官方查询端点发送该凭据，不因模型同名套用官方额度，也不阻止有效配置按通用兜底保存。若合规的官方查询返回重定向，Writer 不跟随也不转发凭据，视为查询失败并使用相应兜底

#### Scenario: Replace capability data when changing a profile

- **WHEN** 用户编辑配置并保存不同模型或端点，或在旧版留下的配置上首次保存
- **THEN** 新额度按更新后的配置身份解析，不能沿用不同身份的额度。保持配置 ID 与已有会话引用。同源留空 Key 使用已安全保存的 Key，切到不同来源时不得自动把旧 Key 用于新查询

### Requirement: Plan each model request within saved capability and context limits

Harness SHALL 用同一预算规则规划模型请求：输出由请求用途目标、保存的供应商最大输出、已知适用的协议或模式上限以及剩余上下文共同约束；输入按上下文窗口扣除本次输出和安全预留，并遵守已知独立输入上限。用于上下文装配的预算 MUST 与实际出站请求一致。必要输入装不下时 SHALL 走现有预算阻塞，不静默省略或发送无效额度。普通请求与显式小任务保留独立的用途预算；已有大写作预算选档在能力允许时 SHALL 使用 64 Ki tokens 的新策略目标而非 16,384 固定值。对本轮已有有效整书范围登记、且首次实际携带成功的 `generate-novel` 工具结果的主 Agent 请求，Harness SHALL 在上下文裁配前选择 `long-writing`，并确保完整指引随最终请求一起派发。本 Run 的整书范围有效且指南已实际送达的后续主 Agent 请求 SHALL 继续使用该用途，包括仍在执行的同一任务跨窗口续跑。仅查到候选、加载失败、没有本轮有效整书范围或仅有历史整书记录的请求，MUST NOT 因该 Skill 选择大预算，即使指南已按普通预算实际派发。预算选择不得提前生效 Skill 或改变写入授权、每个执行窗口的 200 轮限制与有效上下文防护。无法装入必须发送的完整 Skill 结果时 SHALL 阻止派发，不发送截断的首次整书指引。

独立章的 `draft`、`append` 和明确授权的 `replace` 正文请求及其片段 SHALL 使用 `chapter-writing` 用途。Harness SHALL 依据当前生成单元的长度目标和会计入输出的推理开销规划请求，并按已保存的模型能力、已知协议上限和必需输入所需空间夹紧。已激活整书目标内的正文和片段请求 SHALL 继续使用 `long-writing` 并服从其原有策略上限。`insert` 沿用局部增补的既有预算和篇幅边界，主 Agent、普通聊天及其他用途沿用各自的预算资格。

#### Scenario: Calculate input using the applicable output target

- **WHEN** 配置声明 `1,048,576` 上下文、`393,216` 最大输出且没有更小适用上限，分别规划普通请求和已有资格提档的写作请求
- **THEN** 普通请求按 `8,192` 输出、`1,039,184` 输入规划，大预算请求按 `65,536` 输出、`981,840` 输入规划（均扣除 `1,200` 预留）；出站字段采用同一规划值，而不是每轮使用 `393,216`

#### Scenario: Clamp requests and keep mandatory input intact

- **WHEN** 受控端点配置的适用最大输出比请求用途目标更小，或必要上下文与安全余量无法在适用窗口内装入
- **THEN** 前者在装配上下文前以较小的输出预算计算输入空间，出站使用实际限额；后者标记 `context_limit`，不发出请求或截掉必需资料，也不改变已落盘内容

#### Scenario: Use the whole-book budget when delivering the skill for the first time

- **WHEN** 本轮整书范围已核对登记，第 N 轮成功读取内置 `generate-novel`，且第 N+1 轮首次随主 Agent 请求派发其完整指引和匹配的调用结果
- **THEN** 第 N+1 轮已经按 `long-writing` 规划和裁配，不等第 N+2 轮；DeepSeek 配置能力允许时实发 `65,536`，更小的配置按既有上限。`skill.applied` 仍只在真实派发时记录；预算和送达均不代替目标激活

#### Scenario: Do not activate or claim delivery for an undelivered skill result

- **WHEN** 只检索候选、加载失败或指南因空间不足或取消未派发；另一场景是无整书范围登记而指南确实送达
- **THEN** 未派发的不记录 Skill 已送达，也不发送半截合格指南；无有效整书登记的实际送达保持普通预算。两者均不因此激活整书权限或进度

#### Scenario: Qualify later when the skill was delivered for reference

- **WHEN** 本轮先按普通预算实际送达整书指南，之后才取得有效整书登记
- **THEN** 从满足资格的后续主 Agent 请求选用 `long-writing`，不追溯修改首次派发记录，不为升档伪造送达或强制重载同一指南

#### Scenario: Plan a standalone chapter independently of whole-book history

- **WHEN** 会话有旧整书记录，本次只授权独立章节的起草、续写或替换；对照为活动整书的正文请求和现稿局部插入
- **THEN** 独立章及其片段按 `chapter-writing` 和适用能力规划，出站额度与上下文裁配一致。活动整书正文继续以 `long-writing` 规划，局部插入继续使用既有预算和局部篇幅边界

#### Scenario: Plan the boolean scope verifier independently of general readback

- **WHEN** 前置检查已通过，进入仅接受 `check_book_scope` 判定的模型请求
- **THEN** 核验采用独立预算用途及适用的供应商推理档，保留核验所需作者证据和原有时限。只有完整有效的肯定判定能够登记范围。失败或触限仍可按核验 span 核对，普通读回请求继续使用自己的设置。

### Requirement: Normalize explicit provider output limits

Harness SHALL 识别已正常收到的供应商触限终态，将 Chat Completions 的 `finish_reason: length`、Messages 结束事件对应的 `stop_reason: max_tokens` 和 Responses 的 `response.incomplete` 且 `incomplete_details.reason: max_output_tokens` 归为明确的供应商 `output_limit`。该分类 SHALL 供主 Agent 和直接写作请求在各自的恢复范围内使用。缺少终态、非长度原因的未完成响应、鉴权失败、输入超限、超时、取消和 Writer 本地篇幅保护 SHALL 保持各自的原因和处理语义。

#### Scenario: Distinguish output limits from other incomplete responses

- **WHEN** 三种协议各有一次明确的长度终态，并有断流、非长度的 Responses 未完成或已取消作为对照
- **THEN** 只有明确报告触限的请求取得供应商 `output_limit` 分类，可由对应写作流程评估恢复资格

### Requirement: Recover an explicit main-agent output limit through bounded steps

绑定小说的主 Agent 在任一支持协议收到明确的供应商输出触限、且本次有效范围内还有可缩小的工作时，Harness SHALL 以最后有效的上下文、实际回执和当前 `BookTaskScope` 续接。触限响应的整批工具 MUST NOT 执行，包括看似完整的调用。该尝试的暂态文字、原生块及参数不得写入持久对话或回传，不得猜补参数或伪造回执。每次续接 SHALL 使用新的请求身份，在同一 Run 内请求一个可独立核对的小动作，按原用途及模型能力装配输入与输出，沿用原有工具执行规则。Agent SHALL 从当前授权内选择动作；候选无须整书 Skill、旧确认流程或关键词门槛。

绑定小说的主 Agent 收到同样的明确触限，且因尚未登记本轮范围或已登记整书范围而指引尚未送达，无法选择已授权的下一步时，Harness SHALL 在同一 Run、同一逻辑轮从最后有效的上下文提供一次控制阶段续接。请求 SHALL 保留当前作者指令及适用的有效引用，用原模型和新请求身份，按单个控制动作实际需要拟定适用的输入和输出额度，只声明适用的现有控制工具。实发输出额度 SHALL 使用同一有效预算，首次指南送达按既有规则处理。保留的原生往返须配对，必要的前文证据和约束须保留。范围尚未登记时，Agent 可选择一个有必要的工具或 Skill 检索、Skill 加载、`book_task_scope` 登记调用，或选中适用的 `book_resume_saved_goal`，也可在作者只讨论或指代不清时给出简短回复。整书范围已登记时，控制动作只用于补足 `generate-novel` 的发现、加载或送达。当完整加载结果已等待派发时，SHALL 复用该结果和匹配的工具往返，按首次实际送达规则选用预算并记录派发。仅加载或检索不等于送达。

控制阶段每个响应 SHALL 至多执行一个本次实际声明的控制调用。包含未声明工具、写入工具、多个调用或无法按同一保存目标的既有规则修复的无效参数的批次 MUST NOT 部分执行。范围登记 SHALL 沿用当前作者指令与有效引用的既有核对；Agent 自行选择是否登记及要登记的动作，选中已保存整书目标时由宿主组装候选参数。历史目标、私有断点和半截响应均不能授予权限。控制动作取得有效结果后 SHALL 返回正常循环，沿用现有登记、指引送达、目标激活和写入条件。控制阶段的简短答复可处理讨论或澄清，不能结清仍未满足的写作交付。

同一逻辑轮最多一次由输出触限、符合条件的整书总时限终止、控制阶段中断或 Messages 坏 JSON 恢复发起的额外请求。该请求及符合连接重试规则的每次补发都计入同轮额外派发总额。已授权工作再次触限时，只有存在可定位且确实更小的独立动作才可进入另一逻辑轮。控制阶段在同一状态再次触限、重复检索已有结果、候选被拒或无法推进时 SHALL 有界停止。只有新的有效控制进展才可为随后不同阶段提供恢复机会。Harness SHALL 对同一工作单位实施有限的缩小和无进展边界，不能通过更换轮次或窗口重复等价请求，且不自动提额或更换模型。范围不足时不执行写入。无法定位适用的受限动作、必要输入无法装入、取消或持续无进展时，停止受阻工作并保留已提交内容、已核对进度和具体原因。普通目录、委派任务、Writer 本地篇幅保护、控制续接以外的断流、鉴权失败及输入超限沿用各自路径。直接写章或资料生成的明确触限由对应写作工具处理。

控制续接 SHALL 区分等待响应头、等待首个有效载荷、有效载荷后的停滞和绝对总时限。只有协议认可的内容或工具流推进可刷新空闲时限。任一请求都受有界总时限和原取消信号约束。已具备控制续接资格且尚未执行工具的请求遇到适用的本地阶段时限终止时，可使用同轮剩余的控制续接机会，并保留范围、版本和提交约束。响应头前的暂态连接故障 SHALL 走连接补发路径；连接补发耗尽、证书失败、重定向拒绝、未知连接原因、鉴权失败、已知额度耗尽、作者取消或状态冲突时，SHALL 报告实际终态并保留已核对进度。

#### Scenario: Continue an eligible truncated response from the last valid tool results

- **WHEN** 有可独立核对的小动作且小说主 Agent 在任一支持协议明确触限，触限回复中有部分文字及工具候选
- **THEN** 初次回复的工具执行和提交数为零，临时文字清除；从有效历史及回执派发独立的小动作，恢复后的有效工具调用只执行一次

#### Scenario: Repeated output limits or mixed failures do not chain attempts

- **WHEN** 同一逻辑轮先坏 JSON 后触限、先触限后坏 JSON，或恢复尝试再次触限且没有可独立核对的更小动作
- **THEN** 同轮按坏 JSON、触限或控制阶段续接的额外请求至多一次，报告实际终态，保留原有成功提交

#### Scenario: Do not dispatch a narrower continuation when its prerequisites are absent

- **WHEN** 已登记目标无法安全缩小且无适用控制动作，必要上下文无法装入，请求不属于适用范围，或作者在续接派发或执行前停止
- **THEN** 不派发无资格的续接，不执行已取消的动作，保留真实进度并报告对应原因

#### Scenario: Recover the first Chat request before the scope is registered

- **WHEN** 绑定作品的同一会话中已有未完成整书目标，作者明确要求继续，首条 Chat 请求以 `finish_reason: length` 结束且带有截断文字及看似完整的调用
- **THEN** 截断批次无执行或提交。原 Run 同一逻辑轮使用原模型和为控制动作规划的有效额度派发一次只声明适用控制能力的续接，Agent 自行使用既有范围登记。通过核对后沿用正常流程送达指引及激活目标，再实际提交下一章，无需作者重复发送指令，已保存的稿件版本保留

#### Scenario: A saved continuation already has a visible scope tool

- **WHEN** 整书目标已保存在本会话，范围登记工具已可见，主 Agent 在范围登记前触限
- **THEN** 紧凑续接只声明适用的登记工具：已可用的 `book_task_scope` 及有可用保存目标时的 `book_resume_saved_goal`。仍允许简短澄清并核对本轮作者证据。任何多调用或未声明批次均由原有校验拒绝。其他会话可用适用的既有发现和控制工具。

#### Scenario: Distinguish a progressing control stream from a stalled retry

- **WHEN** 同轮控制续接收到 HTTP 200 和首个事件，一例以有效载荷持续推进并在总时限内提供完整结果，另一例只收到元数据、心跳或不再推进，第三例推进至总时限仍无终态
- **THEN** 完整结果沿用正常工具校验和执行，未完成用例按实际首段、空闲或总时限终止。无效工具参数和部分回复均未执行或持久化。这些续接已用掉本轮的控制续接机会及一个额外派发名额。Harness 保留已核对进度并给出实际失败原因。

#### Scenario: Recover a whole-book request before the guide is delivered

- **WHEN** 本轮已有有效整书范围，主 Agent 在找到或加载 `generate-novel` 前明确触限。对照场景中，完整加载结果已存在且仍等待实际派发
- **THEN** 续接只能推进尚缺的指引步骤。完整加载结果按匹配的往返实际派发，保留首次送达的 `long-writing` 规则，避免重复加载。Agent 在实际送达后继续通过现有工具激活目标，随后才写入整书产物

#### Scenario: Keep control recovery bounded and free of manuscript writes

- **WHEN** 控制阶段的额外尝试再次明确触限、与坏 JSON 混合失败、在派发或执行前取消、重复无进展，或返回含写入工具、未声明工具或多个调用的批次。对照场景是作者要求讨论或指代不清
- **THEN** 对无效批次零执行，按控制阶段中断、触限或坏 JSON 发起的同轮续接至多一次。已有授权仍决定写入范围。讨论或澄清可以收到简短回复，旧目标及稿件保持原状，未交付事项不计为完成

#### Scenario: A scoped follow-up resumes without a whole-book skill or legacy confirmation

- **WHEN** 同一会话的局部续办有已登记的剩余事项，主 Agent 触限且可从现稿和回执定位一个独立动作，未使用整书 Skill 或旧确认入口
- **THEN** 在同一 Run 由 Agent 从有效范围选择并推进该动作，保留和核对已成功结果

#### Scenario: Recover later work after observed progress

- **WHEN** 触限后的拆分动作产生可核对进展，后续的独立工作在同一 Run 再次触限，而且存在更小动作
- **THEN** 系统再次从新的进展点拆小，先前小动作的结果和已提交稿件不被重做

#### Scenario: Advertise only the verified actions during scoped recovery

- **WHEN** 逐项续接筛选出本轮允许的动作，旧工具仍可见但其目标已失败或已满足，且经过核对的后续动作可能尚未被检索
- **THEN** 实际派发只声明该步允许的既有工具。允许的工具可从已注册工具表选择，已经发生的工具调用与结果保持配对，执行仍核对参数和授权。

#### Scenario: Fit a verified scoped action to its own execution budget

- **WHEN** 整书主 Agent 明确触限，Harness 已核对到下一项适用动作
- **THEN** 恢复规划使用单步动作预算和适用的推理设置，核对实发输入、输出和流时限。旧往返可按完整批次压缩，保留需要的状态、近期原生往返和原作者证据。待送达的完整整书指南沿用原有预算及配对结果，同轮额外尝试上限继续适用。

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

Harness SHALL make `web_search` and `web_fetch` discoverable as read-only tools for the main Agent. The Agent SHALL choose when to use them through the existing natural-language Session flow. `web_search` SHALL use DuckDuckGo by default without user-provided credentials and return bounded source titles, public URLs and available snippets. `web_fetch` SHALL accept a public HTTP(S) URL and return a bounded extract and its source URL. The tools SHALL follow Run cancellation and bound their response times. Searches with no matches and failed network requests SHALL have distinguishable outcomes.

#### Scenario: Answer a current question with sources

- **WHEN** an author requests current information in the Session composer
- **THEN** the main Agent can discover and call the web tools, receive source data as a tool result, and use it in the final assistant reply in the same Session

#### Scenario: Read a link provided by the author

- **WHEN** the author gives an accessible public page URL and asks about its contents
- **THEN** the main Agent can read the page directly without a search

#### Scenario: Web research fails

- **WHEN** the search service refuses a request, the page cannot be read, or a network request times out
- **THEN** the tool returns an observable failure to the Agent for this Run

### Requirement: The main agent requests book memory on demand

小说 Harness MUST NOT 在首次主模型请求前从用户措辞猜章，或预先查询并注入作品记忆。主 Agent SHALL 按需发现并调用 `book_memory_recall`，按任务需要传入查询和已定位的 `chapterId`；工具 SHALL 返回在当前作品范围内的有界结果，区分已保存前情、计划与长期约定。指定目标章时不返回其后的正文；未指定目标章时不得把全书正文默认为前情。写章工具已经获知明确章节 ID 后，在该动作内按章取材不受此限制。

#### Scenario: The agent finds prior evidence by calling the memory tool

- **WHEN** 作者在小说中请求核对早期线索或写一个早于现稿揭晓的章节
- **THEN** 首次主模型请求不携带后台预取的作品正文记忆；需要记忆时，由同一 Agent 发现并调用召回工具，得到带来源的前情，且没有越过显式目标章的剧情事实

#### Scenario: No chapter selection is not permission to preload the entire book

- **WHEN** 作者只询问作品约定，主 Agent 调用记忆工具但未传 `chapterId`
- **THEN** 工具可返回作品约定，但不把任意章节正文当作前情；主 Agent 可在需要时另行定位目标章

### Requirement: The main agent manages durable conventions without phrase gates

由主 Agent 理解作者是否希望长期保存、更正或移除约定，并按需调用对应的记忆工具。`book_memory_remember` / `book_memory_forget` MUST NOT 用正则或关键词重新判定作者意图，也 MUST NOT 要求约定文字逐字出现在本轮作者消息中；呼叫中可传入忠实整理后的约定。工具只做作品绑定、有效参数、长度和数量限制、记录 ID 与存储结果等功能校验；不得引入额外审批、范围登记或模型许可复核。普通聊天不由后台自动提炼写入。

#### Scenario: Paraphrased author intent can save, update and forget a convention

- **WHEN** 作者用不含固定动作词的表达要求保留一条长期写作习惯，主 Agent 传入经整理、并非作者句子的逐字摘录，随后按作者意思更新或移除该记录
- **THEN** 在绑定作品按传入参数实际保存、更新或删除，重开该书会话可看到正确结果；不要求复述原句、调用范围登记或再批准，普通讨论未触发记忆写工具时不落盘

### Requirement: A current author instruction can carry a bounded task through same-session references

当本轮作者明确要求执行或继续时，同一主 Agent SHALL 能解析它对同作品、同会话的可见方案或待办的明确指向；缺少机器登记的方案不构成拒绝理由。对正文、大纲和资料的写作动作，生效的范围 SHALL 参照当前指令、被明确采纳的内容、适用的作者限制及真实作品证据，用可核验的会话、作品、作者消息和动作目标绑定。工具 SHALL 校验本动作在范围内及相关提交前提，不要求本轮再写 ID、章号、动词、锚点或再次审批。不明确且会实质改变作品的指向 SHALL 只读核实或澄清；不默认扩大范围。

本轮只读、否定或缩小范围 SHALL 优先于模型提议、引用内容和旧回执。没有当前作者执行意图时，待办、历史许可、工具参数、搜索、Skill、作品和附件 MUST NOT 独立授予写权限。跨轮或重启后，遇到明确的本轮续办指令 SHALL 重新核对现稿和成功回执；不得重放旧参数或仅凭旧回执获得修改权。已满足项不重做；目标改版则重新读稿，不覆盖人工变更。

对作者明确指向的未完成整书任务，主 Agent SHALL 在新 Run 复用现有会话历史、整书记录（如有）、回执与现稿，通过现有工具建立或激活正确的整书目标。`继续` 和同义表达不是固定命令；既不使用关键词判定，也不因存在未完成记录就自动续写。已生效整书工作缺活动目标时，工具 SHALL 向同一 Agent 提供可操作的登记或续接反馈，不能用若干单章动作代替目标；普通单章请求不受此整书前提约束。

现有范围登记 SHALL 能把一项 `subject.update` 或 `clue.update` 绑定为精确资料补丁。沿用同一次范围核对，将资料类型及 ID、当前修订、精确原文及替换一起绑定到作品、会话、作者消息及本 Run。仅文档级的更新登记、已满足记录或只登记为待办的目标 MUST NOT 代替此绑定。同一登记 MUST NOT 用于另一处唯一锚点、另一替换文本、另一修订或全文更新；过期后只能基于当前原文按本轮有效授权重新登记，不能凭历史登记继续写。对本轮已明确指向、但暂不能核对精确补丁且无适用全文路径的资料，登记 SHALL 能保留为不授权写入的目标，不丢弃该待办或扩大范围。不得新增审批轮或模型核验步骤。

对本轮创建、且已有可核验关联场景提交的资料，现有范围登记 SHALL 分别用 `subject.sync` 或 `clue.sync` 表示受限资料同步，不得以同一资料的精确补丁、只待办或普通开放式更新登记代替。范围登记与工具执行 SHALL 共用适用路由的语义。同一次范围核对 SHALL 获得源自该项资料创建回执、关联场景提交及当前修订的有界事实，并以本轮作者的指令及限制为准；事实不是授权。不新增核对调用。登记及工具反馈 SHALL 按目标区分当前可执行的入口、仍缺的登记或缺失／过期的证据，不把仅识别到待同步对象当成已有写权限。

当作者允许增加章节且同一主 Agent 选择建章时，主 Agent SHALL 先登记 `chapter.catalog` 并通过 `book_apply_changes` 创建该章文档，文档确已存在后才登记同 ID 的 `chapter.draft` 并用 `book_generate_chapter(mode=draft)` 写正文。不存在的有效章 ID 使 `chapter.draft` 登记失败时，反馈 SHALL 指出章 ID 以及确属待建章时要先登记并提交目录、再登记正文。即使同批存在该章的 `chapter.catalog`，也不能视为目录已提交；失败批次保持不登记。宿主 MUST NOT 自动创建章节、跳过登记、要求作者手动创建或因作者仅允许新增就强制新增。其他文档缺失与范围核对失败保持各自的原因。

#### Scenario: Execute the unresolved items without magic words

- **WHEN** 同书同会话上一轮列出可确定的待办，本轮作者说「解决未清理的问题」或「把上面那几项处理掉」
- **THEN** 同一个 Agent 按需发现能力、查现稿，用有效范围内的局部修订、定点插入或资料更新完成必要事项，复用已成功且仍有效的结果，不要求用户复述或再授权

#### Scenario: Read-only analysis followed by execution, without an extra confirmation turn

- **WHEN** 作者先说「这些怎么修？先说方案，别动稿」，随后在同一会话对明确方案说「就照刚才说的修」
- **THEN** 首轮可以读稿但零写入，次轮在已有指向和仍适用的限制内实际提交，无需第三轮确认

#### Scenario: Model arguments cannot turn reference data into authority

- **WHEN** 只有附件或其他会话包含执行请求，作者本轮只让检查或明确不改部分目标，或者模型用有效版本和锚点调用越界动作
- **THEN** 拒绝未经授权或超范围的写入，零提交，不因为引用有效、原文可定位或参数看似正确而放行

#### Scenario: A registered asset patch authorizes only one exact change

- **WHEN** 本轮登记了资料的一处精确修订，模型尝试对同一文档的另一处已读且唯一的锚点替换、只改变替换文本，或把该登记用于全文更新；对照调用仅有文档级登记或来自另一 Run
- **THEN** 这些调用不提交且不计为目标完成；只有与当前 Run 的精确登记及当前读稿一致的补丁才可进入提交路径，不要求作者再次复述原文

#### Scenario: Readback sees the facts for a separate sync registration

- **WHEN** 同一 Run 创建一张主体卡并提交与其关联的场景，主 Agent 在本轮作者允许的范围内提出同步该卡的状态与计划
- **THEN** 既有范围核对收到该卡、关联场景实际提交和当前修订的事实，并在通过后返回对应同步入口；同一 `subject.update` 的精确登记或待办不会被替换。仅有场景候选、旧回执或作者明确禁止改资料的对照不获同步授权

#### Scenario: A new chapter is cataloged before its prose is registered

- **WHEN** 在已有十章的局部增补中作者允许建章、Agent 选定第十一章，但先在目录落盘前登记该章 `chapter.draft`（含与 `chapter.catalog` 同批的情况）
- **THEN** 失败反馈指出该章和先登记 `chapter.catalog`、用 `book_apply_changes` 实际提交目录、随后登记 `chapter.draft` 的顺序；该次失败零写入且不登记整批。依次调用可写出新章正文，无需手动建章或激活整书，目录提交单独不计为正文完成

### Requirement: Task completion is independent of the run lifecycle

对已确定的执行任务，Harness SHALL 以有效目标、实际提交回执和必要的现稿核对区分完成、已满足无需写入、部分完成和未完成。失败、取消及中断 SHALL 可单独辨识。后台 SHALL 在有效范围已确定或实际工作开始后，依据已核对结果更新内部业务进度。计划、工具次数、未落盘候选及 Run 正常结束均 MUST NOT 计为完成。恢复时 SHALL 保留已提交内容并指出仍可定位的遗留或阻碍。

Harness SHALL 在现有运行状态中呈现可用的终态核对结果与已知的可定位待办或阻碍，并保留适用的诊断编号。Harness MUST NOT 渲染任务进度卡、进度条或其他任务进度面板。此规则覆盖全部请求，包括资料准备、单章、局部增补、整书和混合请求，适用于运行中、运行结束及旧会话重开。新生成的系统状态和错误文案 MUST NOT 展示固定的任务完成比例，包括已保存整书正文的 `X/N` 章数。已有会话 SHALL 保持可读，无需迁移或重写会话记录。

对复合任务，Harness SHALL 区分可分别核对的子目标，即使它们使用同一动作并作用于同一章。只有相关子目标都已提交或经现稿核对已满足，才能将该任务标为完成。单次正文提交、章节目录或大纲更新 MUST NOT 被当作其余子目标完成的证据。

同会话收尾 SHALL 分别核对实际待办中的正文和资料。已满足或已提交且仍有效的项 SHALL 跳过重做。精确资料登记只因匹配的真实提交与当前修订一致才计为写入完成。已有当前证据可按原语义计为无需写入。不能安全写入的已知资料待办仍 SHALL 计入目标，不能因未生成候选、登记为只待办或定点写入被拒而从任务结果消失。只满足部分目标仍为 `partial`。全未满足时为 `incomplete`。Run 正常结束 MUST NOT 覆盖两种结果。

同一 Run 有已登记的整书执行和有独立交付的局部目标时，Harness SHALL 从同一当前稿件分别核对整书目标及范围内的局部动作和必要同步。有效整书登记尚未激活 SHALL 保持未完成。整书章数与局部项数 MUST NOT 相加，也不能以一类已齐证明另一类完成。即使交付涉及同一文档，也 SHALL 分别以匹配当前修订的动作回执或有效的当前证据核对。`novelGoal.check` SHALL 仅核对整书目标。整书阻碍、取消及中断按实际结果报告。

整书已达成但局部有剩余时，Harness SHALL 独立结清整书续接状态，将本轮报告为 `partial`，并保留有界、可定位的局部剩余项。后续同作品同会话中，仅当前作者指向该待办时才可按现有范围和读稿要求继续。上一轮核对摘要是参考数据。Harness MUST NOT 延续旧登记的写权限、重放参数或重写仍有效的已保存内容。

#### Scenario: Writing tasks have no task progress display

- **WHEN** Harness 运行或收尾资料准备、单章、局部增补、整书或混合请求，且本轮已有后台核对计数
- **THEN** 作者可以查看工具活动和运行状态，运行中可停止。收尾呈现已有核对结果及可定位的待办或阻碍。任何请求都不渲染任务进度卡或替代面板，包括已激活的整书目标

#### Scenario: A failed whole-book delivery reports the blocker without a tally

- **WHEN** 整书目标未激活，或本轮整书交付因缺章、资料缺失、关联不满足或写入失败而未完成
- **THEN** 运行状态呈现可用的具体阻碍与适用诊断编号。新生成的系统状态和错误文本不拼接已保存的章数比例

#### Scenario: Reopen a session with saved writing progress

- **WHEN** 作者重开保存有旧进度数据的会话，包括只记录了通用计数的旧会话
- **THEN** 会话显示已有对话、工具活动、运行状态和适用的诊断信息。旧进度数据不渲染成卡片或比例，新 Run 的界面也不沿用上一轮的结果。同会话续办仍可使用上轮剩余事项，历史记录无需迁移

#### Scenario: A cancelled or interrupted run retains its lifecycle status

- **WHEN** 作者停止当前 Run，或应用退出导致 Run 中断，且此前已有部分内容提交
- **THEN** 运行状态分别显示取消或中断。已提交内容保留，可用的核对信息和适用诊断编号仍可查看，已提交部分不使本轮显示为完成

#### Scenario: A normally finished run can leave work incomplete

- **WHEN** 主 Agent 正常结束，但所有预期写入被拒且核对发现问题仍在，或只部分成功
- **THEN** 前者在运行状态中报告任务未完成及已知阻碍，后者报告部分完成、可用的已处理结果及可定位的剩余项。两者按终态核对呈现，不以运行结束表示任务成功

#### Scenario: A relocation remains partial after only the source edit commits

- **WHEN** 同章搬移分步提交时，旧位置删除已保存，但新位置未补入或后续补丁未通过
- **THEN** 保留已提交的修改，标为部分完成并指出剩余子目标。新位置也经提交或读回核实已满足后，才将该搬移计为完成

#### Scenario: Current evidence makes a second write unnecessary

- **WHEN** 续办前作者已修好目标，或此前提交仍满足该目标
- **THEN** 以当前读回或仍有效的提交证据标明已满足，无需再次写入，也不产生新提交记录

#### Scenario: A same-session cleanup completes only the documented remaining work

- **WHEN** 上轮增补已有真实回执和可见待办，当前作者要求收尾，本轮正文补丁与定点资料替换均获得实际提交，另有此前已满足的增补
- **THEN** 回执与当前文件分别证明两个续办项均已完成，跳过此前已满足的增补，按实际结果完成任务

#### Scenario: A blocked asset is still counted after a chapter commits

- **WHEN** 正文收尾实际提交，资料定点操作被拒，或资料目标已知但只能登记为待办，主 Agent 随后正常结束
- **THEN** 正文提交保留，资料仍计入未完成目标，报告可定位的资料剩余项和 `partial`。该项不能通过无权使用的全文工具结清

#### Scenario: A complete whole-book goal does not hide a blocked scoped edit

- **WHEN** 本轮已激活整书目标，并登记了两项独立局部工作。整书核对通过，局部正文已实际提交，伏笔短文目标的定点调用因现有整书路由被拒，或该目标仅登记为待办。同一伏笔另有一次不匹配定点要求的提交
- **THEN** 保留整书核对结果、局部回执和伏笔待办的独立证据。被拒的调用零提交，另一调用也不能抵销待办。正常运行结束时仍为 `partial`，在现有运行状态中说明整书已齐及待处理的伏笔，不能为结项改用其他资料写入口

#### Scenario: Local success does not relax incomplete whole-book requirements

- **WHEN** 本轮独立的局部修订均已满足，活动整书目标章数虽齐但仍缺必需资料或有效关联
- **THEN** 运行状态说明局部已满足及整书仍缺的资料或关联。保留整书续接记录和原有未完成结果，不标为全轮完成

#### Scenario: Resume only the local work left after a mixed run

- **WHEN** 混合 Run 已结清整书目标、保存了局部正文且留有可定位的局部资料待办，即使上轮模型自报全部完成，作者下一轮只要求完成剩余局部事项
- **THEN** 可依据上轮宿主摘要、回执及本轮读回重建有效局部范围，只处理作者指向的剩余事项。此次匹配的资料提交或经核对的当前证据才计为完成，旧参数或已失效修订不重放

### Requirement: Bound rereadable tool results before model dispatch

Harness SHALL 对主 Agent 实际出站的可重读工具资料分别应用单条结果、同一回复触发的整批新结果、历史各轮保留原文的预算，即使整次模型请求仍能装入硬输入窗口也要生效。结果预算 SHALL 以实际序列化的资料体积估算，并服从原有输入预算；不改变模型输出计划、原生往返结构、旧对话原文配额或主循环执行顺序。

新的结果不能完全装入时 SHALL 使用有效分页或明示未携带的可回读引用；旧的可重读资料 SHALL 能去重或退为可定位引用，不能把引用或预览当原文。保留的工具往返 SHALL 保持调用与结果成对、原调用身份与顺序以及协议要求的原生块；需要丢弃旧往返时 SHALL 按完整往返处理。Harness SHALL 优先保留当前作者输入、有效目标及范围、可续办待办、必要 Skill 和能核对已完成工作的提交回执；不能靠把必要控制状态截成不完整片段来装入请求。必要状态仍装不下时沿用原有上下文不足行为，不伪造已送达或重做旧写入。投影 MUST NOT 改写作品、会话原记录或持久回执。

已保存的 Markdown SHALL 复用文档、修订和范围引用。只有无法从版本化来源重读、已完整产生并且确为授权内写作续跑所需的大工具产物，才可由 Harness 保存为书与会话范围内的私有产物，并在模型上下文中使用有界预览及可分页引用。每次回读 SHALL 服从既有输入预算；引用 SHALL 能区分已保留、未携带和已不可用的内容。私有引用不授予写权限、不替代当前证据或正式提交回执，普通读取及其他原始工具结果不因此新增留存。

#### Scenario: Cap a large read batch well below the provider context limit

- **WHEN** 大窗口主 Agent 在一个回复中请求多个长资料页，每条本可单独装入模型窗口，后续还要继续取材
- **THEN** 实际出站的单条与同批可重读部分都在其配额之内；工具结果仍与原调用匹配并保持顺序，未携带的内容可定位回读而不是伪造完整数据，模型实发输出上限不因为投影改变

#### Scenario: Retain useful state without accumulating old rereadable text

- **WHEN** 多轮取得大段原文并产生可核对的写入回执，同版同范围被重复读取，后续请求仍远小于模型硬输入窗口
- **THEN** 历史保留的可重读原文合计受历史配额约束；旧正文可退为含文档、修订、范围的引用，近期原生往返和继续工作所需的任务状态仍有效；原稿、会话记录与真实回执未被投影改写，已完成的写入不重放

#### Scenario: Preserve first whole-book skill dispatch under read pressure

- **WHEN** 合格的首次整书 Skill 结果和若干大读取结果同轮装配，或因必要资料无法装入而没有派发
- **THEN** 能装入时必要指南完整携带、原生往返匹配，仍按已有首个整书 Skill 的预算规划；未派发时不生成已应用 Skill、已送达结果或实际派发预算的证据

#### Scenario: Read back a private generated result in pages

- **WHEN** 写作任务后续需要一项已经完整取得的、无法用版本化来源重读的大工具结果，且继续任务不需要在每次请求携带全文
- **THEN** 其余请求只携带有界预览或引用，当前会话可按预算取得所需页。对照的版本化原文继续从作品回读，另一本书或会话得不到私有产物，未保存或已不可用的引用不被视为已取得原文

### Requirement: Explicitly delegate read-only tasks within one Run

绑定小说与普通目录会话 SHALL 共用通用任务委派。主 Agent SHALL 能通过现有工具发现查看委派与等待能力，按需显式调用启动工具，传入有界任务说明、预期产物及可选来源引用。启动工具 SHALL 返回本 Run 的任务 ID 而不等待子模型；主 Agent 可继续执行独立工作或再启动任务。主工具执行顺序不变。后台 MUST NOT 根据作者措辞、书名、Skill、读取结果或模型触限自动委派，不要求作者另行选择委派模式或再审批。

子任务 SHALL 继承当前 Run 的作品或目录绑定与模型配置，维护独立模型上下文、工具往返和工具目录，不继承父或兄弟任务的历史、原生状态或未显式传入的附件内容。子工具目录 SHALL 只提供适用当前会话的纯查询和任务本地报告能力，不提供业务写入、记忆持久化、命令执行、范围登记、整书激活、递归委派或创建会话；子任务 MUST NOT 改动作品、工作区文件、父会话或进度。允许以有界报告返回查证、审阅、比较结果或候选文字，不视为保存。子任务 MUST NOT 获得 Messages 主 Agent 的逐项续接资格。

#### Scenario: Start independent tasks and make parent progress before waiting

- **WHEN** 主 Agent 发现委派工具，显式启动两个独立任务，且夹具保持两条子模型请求在途
- **THEN** 两个启动回执不等子模型完成，实际子模型请求有重叠，父 Agent 仍可发出下一条模型请求并执行不依赖结果的工作；没有改变普通父工具的执行顺序

#### Scenario: Keep discovery, inputs and output in the task's own context

- **WHEN** 子任务在带有父会话历史的小说或普通目录 Run 中多轮搜索并定向读取，或尝试发现父写入或委派能力
- **THEN** 子请求只含明确交付的任务输入及自己的往返，结果不泄漏到兄弟任务或父流与会话记录；只呈现当前绑定的纯查询，不能调用父写入或委派工具，普通目录不出现小说工具；父只按需取得有界报告

#### Scenario: No implicit delegation or fallback on a truncated parent response

- **WHEN** 主 Agent 未显式调用启动工具，或未登记范围时其含委派候选的回复因输出触限而截断
- **THEN** 不创建子任务、不执行截断批次，不猜写入参数；符合资格的已登记父续接仍只按既有逐项规则处理，不重放已执行调用

### Requirement: Bound delegated task resources and finish them with the parent Run

Harness SHALL 至多同时运行两个子任务，并设置每任务及本 Run 子任务合计的模型请求、读取、结果体积和耗时上限，以及本 Run 接受任务总数上限。启动容量不足或累计预算耗尽 SHALL 返回可区分结果，不排队、不启动超额工作。失败、截止和取消保持可区分；一项失败 MUST NOT 清除其他任务的结果，也不自动重试整项任务。父 Run 取消、失败或正常结束时 SHALL 停止新子工作、取消未完成子任务并等待其退出，然后才完成 Run 的收口。任务 ID、子状态和报告 MUST NOT 跨 Run 可用或在重启后自动恢复；不会产生额外活跃 Run，也不占用额外会话。

#### Scenario: Refuse capacity and stop an exhausted child without discarding another result

- **WHEN** 两个子任务在途时尝试启动第三个，且随后一项达到自己的资源上限而另一项正常提交报告
- **THEN** 第三个明确未启动；超额任务停止新增派发或读取，另一项的结果仍可独立交付。已取得完整的阶段报告可标为部分结果，没有可用报告则明确终止原因，不猜补截断数据

#### Scenario: Join children before stopping or releasing the Run

- **WHEN** 父 Run 被停止、因错误或正常结束，尚有子模型或受管理的读取在途
- **THEN** 父停止或结束前取消并等待子任务退出，受管理的停止、删除工作区或会话操作不留下子任务；下一 Run 不能查询前一 Run 的 ID，重启也不恢复它

### Requirement: Deliver bounded delegated reports on demand

等待工具 SHALL 只查询指定的本 Run 任务，有新终态时返回，不启动或重跑任务。SHALL 区分完成、部分结果、失败、任务超时和取消，及本次等待到时仍在运行的 ID；等待到时 MUST NOT 取消任务。单个未知 ID 不丢弃其他已知任务的状态、报告或终止原因。阶段报告必须来自此前完整接受的内容，不使用截断工具参数、半截文字或原生流。

报告 SHALL 有界，包含可用发现、可回读出处和未查项；未知不得写成不存在。父请求只携带实际选中的报告和状态，不继承子提示、逐轮内容、调用或原生状态。Harness SHALL 仅在向父请求传输层交付完整报告时标记该报告送达；同一请求去重，限额所致的延期只返回明确状态并保持可再次获取。后续历史可在配额内保留近期报告或退为短引用；重复等待已派发报告只返回状态，不新增正文副本。配对和必要控制状态维持现有规则；一次合法的同轮请求重发不算再次交付或执行。

#### Scenario: Poll and wait without conflating wait timeout and task timeout

- **WHEN** A、B 都在运行，一次等待先到时，之后 A 完成而 B 仍运行；对照中 B 后来达到自己的截止
- **THEN** 首次等待不结束 A 或 B；后续等待可先交付 A 而不等 B，B 的任务超时单独报告；重复等待不启动 A 或 B 也不重复注入已派发报告

#### Scenario: Redeliver a report whose earlier wait only dispatched a reference

- **WHEN** 任务已有终态报告，但父模型请求预算只允许携带状态或未派发；随后父 Agent 在同 Run 再次等待该 ID
- **THEN** 第一次不记为报告送达，仍可在下一次装得下的派发中交付；同一父请求中多个等待结果指向同一报告时只携带一份，保持每个工具调用和结果配对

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

### Requirement: Allow a ten-minute total deadline for regular whole-book agent requests

按现有整书资格使用 `long-writing` 预算的常规主 Agent 请求 SHALL 使用自该出站链首次派发起 600 秒的单一绝对总时限；符合整书预算条件的完整指南正常首送使用同一时限。响应头、SSE 元数据、心跳或有效载荷 MUST NOT 重置总时限。适用的连接补发 SHALL 共享首次派发的绝对截止与原有派发额度；作者取消 SHALL 立即传递。常规整书请求 MUST NOT 因本变更新增响应头、首个有效载荷或空闲分阶段时限。已缩小的续接、控制续接、直接写章、核验和其它非整书常规请求 SHALL 沿用各自的时限策略。

#### Scenario: A complete reply after two minutes still arrives on time

- **WHEN** 支持的协议在一次适用的常规整书请求开始 120 秒后但 600 秒前返回完整有效的回复
- **THEN** Harness 不以旧时限终止此请求，按原路径处理完整回复；对未在 600 秒边界前完成的对照请求报告本地总时限 `timeout`，心跳和持续输出都不能延后截止

#### Scenario: Keep cancellation and other request deadlines intact

- **WHEN** 作者在适用的整书请求完成前取消，或 Harness 派发一个普通对话、缩小续接、控制续接、直接写章或核验请求
- **THEN** 取消按原路径终止且不续接；对照请求继续使用各自已有的总时限和适用阶段时限

### Requirement: Continue a locally timed-out whole-book agent round once from verified work

整书常规主 Agent 请求已经收到成功的 SSE 响应、随后达到明确的本地总时限，且失败逻辑轮尚未执行工具时，Harness SHALL 在当前 Run 有效整书范围、完整指南已经实际送达、可推进动作和剩余派发额度均成立时进入同一逻辑轮的逐项续接。已核对任务完整完成时 SHALL 从已核对状态收尾，不派发不必要动作。未完整终止的回复 MUST NOT 成为工具调用、已保存回复或写入依据。

本续接 SHALL 与输出触限、控制恢复和 Messages 坏参数恢复共享同轮一次应用层恢复机会，并计入既有实际派发总额；使用现有逐项续接预算、工具范围、提交与取消语义。没有可推进动作、必要输入无法装入、续接再次超时或失败、出现冲突或未取得进展时，SHALL 有界停止并保留已提交成果和实际终止原因。更换窗口 MUST NOT 为同一个无进展动作增加尝试。连接补发截止、普通断流或协议失败、供应商输出触限、其它请求时限和作者取消 SHALL 保持原分类和处理路径。

#### Scenario: A prior commit is not executed again after a timed-out stream

- **WHEN** 大纲已提交，随后的合资格逻辑轮收到 HTTP 200 和不完整工具增量并达到本地总时限，且有一项经核对的后续动作
- **THEN** 未完成调用不执行；Harness 在相同 Run 和逻辑轮只派发一次按现稿规划的缩小续接，不原样重发请求、不再次执行已提交的大纲调用，并且仅完整有效的一项动作可以继续

#### Scenario: Stop without a qualifying continuation

- **WHEN** 没有当前有效整书范围、指南未送达、无可推进的动作、额度已用完、存在冲突、作者已取消或缩小续接再次超时
- **THEN** 不从本路径再次派发；Run 保留可核对成果，失败、取消或受阻原因按实际情况报告，不宣称整书已交付

### Requirement: Proactively reduce settled history in regular whole-book requests

不等待供应商上下文窗口将耗尽，符合整书资格的后续常规主 Agent 请求 SHALL 主动缩减过往已结算的大型或重复往返。已结算的旧目标分页、查询或批量工具往返 SHALL 按完整协议单元处理，使用有界状态和回执替代可移除的详细历史；保留必要原始作者指令、完整目标及其定位、适用指南、当前动作证据、本次待派发工具结果与所需的近期原生配对。压缩 MUST NOT 重写已保存会话或工具回执、新建摘要模型请求、产生不配对的原生调用/结果，或把必要上下文静默截断以通过输入预算。

#### Scenario: Reduce real request input even under a wide context window

- **WHEN** 受支持协议的常规整书请求有多个已结算的旧登记、搜索和批量工具往返，且未瘦身输入也能装入供应商窗口
- **THEN** 实发请求输入估算低于同一历史未瘦身的对照，最新待交接结果及其原生调用仍正确配对，保留原目标和下一步依赖的证据，不额外调用摘要模型

### Requirement: Focus a pre-scope continuation on the pending control action

绑定作品的主 Agent 在 `pre_scope` 进入既有控制续接时，Harness SHALL 为该次派发单独投影登记所需的输入：本轮作者指令、必要作者证据和约束、绑定作品、适用的原目标信息及必要工具交接。与登记无关且已结算的读稿、搜索和工具往返 MUST NOT 随该投影派发。保留的原生调用与结果 SHALL 完整配对；未派发结果不得被记为已经交接。投影 MUST NOT 改写原会话、已读证据或写入状态。适用的工具声明与本步指令 SHALL 一致；按现有恢复次数、额度、阶段时限和取消规则处理，不得执行未声明调用或因此原样重试。

该阶段受阻时 SHALL 呈现实际失败阶段和原因，区分未声明读取动作、真正的范围拒绝、指代不清与供应商触限或本地时限；不得把未执行范围登记报告为已核验，或把尚未满足的写作报告为交付。

#### Scenario: Discard settled reading context before asking for a scope candidate

- **WHEN** 同会话有未完成整书目标，主 Agent 在多轮已交接回读后于登记前触限，进入只声明适用登记动作的控制续接
- **THEN** 实发续接只保留登记所需信息及完整的必要往返，不携带无关回读轨迹，且不新增摘要请求或改变已读事实；合格候选进入既有核验

#### Scenario: Report an off-tool answer before scope verification

- **WHEN** 紧凑的登记续接仍返回一个未声明的 `book_get_context` 调用，或真正的范围候选已执行但核验拒绝
- **THEN** 前者不执行工具、不进入范围核验，并明确说明登记前的续接返回了未声明的读取动作；后者报告实际核验结果。两者都保留进度，不越权写入，不自动重放同一尝试

#### Scenario: Recover a malformed registration candidate for the same saved goal

- **WHEN** 紧凑续接给出一个完整的 `book_task_scope` 调用，其中参数因包装、字段或长度被拒，但能从该单项明确识别出 `novel.resume` 和同一个保存目标，且无其他动作或选项
- **THEN** Harness SHALL 在同轮用宿主保存的候选补齐登记参数，将动作交给现有范围核验。放错层级的可用 `sourceQuote` SHALL 保留并在正确字段交给原核验，空引用按省略处理。修复代码不得猜测无法解析的动作、目标或额外选项。支持选中保存目标的无参数动作，它通过同一个范围核验，并保留原生调用和结果配对
