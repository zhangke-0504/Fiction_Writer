## MODIFIED Requirements

### Requirement: Multiple model profiles and protocol adapters

模型设置 SHALL 支持新增、编辑和保存多条具名配置。每条配置 SHALL 有名称、请求地址和手输的模型 ID，协议置于可展开区。Ollama 配置 SHALL 允许省略 API Key，其他新建配置 SHALL 要求 API Key。新建配置 SHALL 先展示供应商选择页。「模型厂商」 SHALL 提供 DeepSeek、OpenAI API、Claude API、智谱 GLM、Kimi、Qwen、火山引擎（方舟）、Gemini 和 Ollama。所有内置厂商 SHALL 在选择页和已保存配置列表使用随应用打包的官方品牌标识。用户 SHALL 可通过独立的「自定义配置」入口打开同一表单。已保存配置 SHALL 直接打开编辑。

供应商标识与协议 SHALL 分开保存，自定义配置和内置厂商配置 SHALL 均可选择 OpenAI Chat Completions、OpenAI Responses、Anthropic Messages 和 Gemini 原生（GenAI）。各内置厂商的默认地址和协议不变，应用 MUST NOT 自动把已有配置切换到 GenAI。应用 MUST NOT 代理拦截请求或提供账号登录、远程模型选择或用量展示。保存时仅允许已适配的供应商查询选定模型的能力。各协议 SHALL 支持流式文本、完整工具调用和结果回传，并提供不读取作品的连接测试。自定义配置的连接测试 MUST NOT 查询、验证或写回供应商额度，也不以手填额度为测试前提；仅用受限的探针请求分别验证普通文本和工具往返。配置密钥 SHALL 由应用侧单独保护，MUST NOT 出现在配置详情、工具环境、Session 历史、日志或仓库。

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

- **WHEN** 配置填写已适配的 Claude、DeepSeek、智谱、Kimi、Qwen 或火山方舟官方 Messages 基础地址，且未显式选择 GenAI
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

### Requirement: Global panel, directory-bound sessions and run options

应用 SHALL 只在小说编辑页提供「AI」侧栏入口和 `Ctrl+Alt+I`。侧栏顶部 SHALL 将历史、新建 `+` 和关闭控件放在右侧，并移除「本地协作」「Harness」标题及历史页内的重复新建按钮。侧栏及关闭控件 SHALL 提供使用「AI」命名的无障碍名称。

侧栏 SHALL 只查询、创建、切换和删除当前 `bookId` 对应的 Session，小说同名时按 ID 区分。打开侧栏时，SHALL 基于当前小说成功加载的完整会话列表判断是否为空。空历史 SHALL 直接显示「新会话」和输入区。已有历史且尚未选择视图时 SHALL 显示会话历史。关闭侧栏前正在查看的当前小说会话 SHALL 可在重新打开时恢复。历史搜索 SHALL 只按会话名称做归一化子串匹配，搜索框 SHALL 显示「按会话名称查找」。零匹配 SHALL 留在历史视图并显示「没有匹配的会话」。

打开空历史的侧栏和点击顶部 `+` SHALL 使用同一个新会话输入界面。提交首条消息时 SHALL 创建持久化 Session 并用其 ID 启动本轮。创建成功但启动被拒绝时 SHALL 保留输入、参考文件和已取得的会话 ID，允许向同一会话重试。小说 Session SHALL 固定绑定创建时的作品 ID，后台 SHALL 从当前书库解析该作品的实际工作目录。运行、工具和移入回收站时的运行清理 SHALL 使用同一个实际目录。普通目录 Session SHALL 固定绑定创建时的绝对目录。待删恢复和旧会话清理由会话生命周期规则处理。回收站中的小说 Session SHALL 保留历史，在发起运行时报告作品不可用；恢复小说后可按原 Session ID 重新打开会话，不自动发起运行。其余作品不可用的小说 Session SHALL 保留可读历史和既有缺失标记，并在发起运行时报告作品不可用。书库完成小说永久清理后 SHALL 移除该小说的会话。离开编辑页 SHALL 关闭侧栏，已开始的运行由后台继续持有。旧普通目录 Session SHALL 保留后端存储。标题 SHALL 源于该 Session 第一条已保存的非空作者消息，规整并限定显示长度，后续消息不改名。

发送前 SHALL 支持选择已配置模型、该配置适用的思考选项及参考文件。内置配置 SHALL 按模型能力展示已确认可用的选项。首次选择该配置或切换后原选项不适用时，SHALL 选择已声明的默认档位。默认档位未知或能力不可调节时，SHALL 提供「使用模型默认值」。非 GenAI 的自定义配置 SHALL 沿用 `low`／`medium`／`high` 选择、默认 `high` 及无法映射时的现有提示。所有 GenAI 配置（内置或自定义）SHALL 仅提供「使用模型默认值」，模型请求 SHALL 省略思考控制字段。已接受的 Run SHALL 固定所选模型配置、思考选项、能力映射、目录及附件。Harness SHALL 以同一个自然语言发送入口处理讨论和任务。界面及发送请求 MUST NOT 要求对话、单章、整书或继续工作流的模式参数。选中章节如传入，只作为该绑定作品的当前上下文。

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

- **WHEN** 作者从支持 `max` 的内置配置切换到另一个只支持关闭和启用的模型，或切换到能力未知的配置
- **THEN** 选择器更新为新配置可用的选项，同时选中已声明的默认项或「使用模型默认值」

## ADDED Requirements

### Requirement: Gemini native streaming for model profiles

模型配置显式选择 Gemini 原生（GenAI）时，设置页探针和 Harness SHALL 使用同一原生适配器，以配置地址及其原有路径前缀请求对应模型的 `streamGenerateContent` SSE 操作。应用 MUST NOT 替换配置地址的源或版本前缀、自动回退到其他协议或自动尝试其他鉴权方式。请求 SHALL 使用适用的原生鉴权头，Key MUST NOT 进入 URL，且 MUST NOT 随请求重定向转发。

适配器 SHALL 流式输出用户可见文本，消费完整的原生工具调用，并以 `functionResponse` 回传结果。模型返回需要接续的 `thoughtSignature` 时，应用 SHALL 在同一 Run 的后续请求中按原顺序回传携带签名的原始片段，不得改写签名或跨片段合并。服务端提供的原生调用 ID SHALL 与对应工具结果配对；没有原生 ID 时，应用 SHALL 仍能将结果对应到原始调用顺序，且不伪造远端 ID。原生接续状态 MUST NOT 进入持久化 Session 历史或日志。

#### Scenario: Save and reload a custom GenAI profile

- **WHEN** 作者在自定义配置中选择 GenAI、手动填写模型 ID 和请求地址，保存后重新打开应用
- **THEN** 表单和 Harness 都读取 GenAI 协议，保留原地址、模型 ID、供应商标识和手填额度，且不自动查询模型列表或额度，也不改动其他配置

#### Scenario: Explicitly select GenAI for a built-in vendor

- **WHEN** 作者从内置厂商入口打开配置表单，显式选择 GenAI 并填写支持原生操作的地址，保存后重新打开
- **THEN** 应用保留厂商标识及显式协议，用用户填写的基础地址派发 GenAI 请求；不按厂商品牌或原协议重写路由，也不发起该厂商旧协议的能力查询。作者另建该厂商配置时仍获得原预设默认值

#### Scenario: Use an existing profile with only the protocol changed

- **WHEN** 作者打开已有自定义配置，仅把协议切换到 GenAI，保持地址、模型、Key 和额度不变，在保存前点击「测试连接」
- **THEN** 探针使用该表单的新协议、原地址（包括 `/v1` 等配置前缀）、原模型和同源已存 Key，只发送受限的原生文本与工具探针，不读取作品、查询额度或保存配置；文本与工具往返的结果分别可见

#### Scenario: Replay native signed parts and parallel tool responses

- **WHEN** GenAI SSE 分块返回可见文本和多条工具调用，部分原始片段带有签名，且至少两个工具调用的名称相同
- **THEN** 文本逐段显示，工具调用收齐后执行；后续原生请求保留签名所在片段及其顺序，并按原调用顺序回传对应的函数结果，模型可以继续输出文本

#### Scenario: Distinguish GenAI tool failure from connectivity

- **WHEN** 原生文本探针成功，但原生工具调用或结果回传失败
- **THEN** 设置页报告文本连接成功、工具往返未通过，且不切换协议、地址或鉴权方式重试，也不把探针结果当作额度验证
