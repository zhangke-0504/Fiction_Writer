# local-diagnostic-logging Specification

## Purpose

为 Fiction Writer 提供仅保存在本地、按日追加并保留 30 个本地自然日的前后端诊断日志。通过关联标识追踪界面操作、Agent 运行和文件变更，便于排障，不记录凭据或创作内容，也不阻塞应用主功能。

## Requirements

### Requirement: Local daily append-only diagnostic files

应用 SHALL 在当前数据根的 `state/logs/` 为 renderer 和后端分别追加 UTF-8 JSONL 日文件 `frontend-YYYY-MM-DD.jsonl` 和 `backend-YYYY-MM-DD.jsonl`。后端文件包含主进程与后台 worker，须区分来源。普通源码启动 SHALL 写入项目根的 `data/state/logs/`；Windows 安装版 SHALL 写入安装向导所选根的 `<所选根>/data/state/logs/`；E2E SHALL 写入其临时根下的 `state/logs/`。日文件按接纳事件时的本地日期选择，不随 UI 切页、重启或后台重启而清空，也不上传。正常启动须写后端启动和前端就绪记录。未就绪时须避免生成前端就绪记录。记录的时间、启动标识和来源应能区分同日多个应用运行实例。

#### Scenario: Append distinct startups to the same day's files

- **WHEN** 应用在同一个本地自然日正常启动、退出，然后重新启动
- **THEN** 两份原有文件保留第一次的记录且新增第二次的启动记录，两个 `bootId` 不同，不生成额外的每日主文件

#### Scenario: Use the actual application data directory

- **WHEN** 普通源码启动，或 Windows 安装版在用户选择的根下从另一工作目录启动，且旧日志路径仍存在
- **THEN** 本次的两类日文件只在当前数据根的 `state/logs/` 下追加；安装版不写入 `<所选根>/app/` 或旧的 Electron 日志目录

#### Scenario: Isolate desktop test logs

- **WHEN** E2E 在显式临时根目录中启动，随后重启后台或再次启动应用
- **THEN** 两类诊断文件都在 `<FW_TEST_ROOT>/state/logs/` 中追加，常规启动的日志目录和旧日志源保持原状

#### Scenario: Continue daily diagnostics after copying retained files

- **WHEN** 当前本地日期的前端和后端日文件已经从旧目录复制到新日志路径，应用在当天启动
- **THEN** 两个文件各自保留复制的原始字节，并追加本次启动的记录，旧诊断 ID 和本次诊断 ID 都可检索

#### Scenario: Rotate at local midnight without restart

- **WHEN** 应用在本地午夜两侧接纳事件，包括一次与 UTC 日期不同的本地日期
- **THEN** 事件写入自己的本地日文件；即使写入队列跨过午夜，已分配的有效日期也不被更改

#### Scenario: New records remain readable after a truncated line

- **WHEN** 前一次异常退出留下了没有换行结尾的残缺记录，下一次仍在同一天运行
- **THEN** 旧文件不被覆盖，新启动记录从独立行开始，可以作为 JSON 解析

### Requirement: Keep a thirty-local-day diagnostic window

应用 SHALL 在启动和运行中跨日时维护今天及前 29 个本地自然日的日志窗口，按文件名中的有效日期而非修改时间删除过期的普通日志文件。清理不得作用于诊断目录之外、非本应用格式、无效日期或链接；时钟回拨时不把未来日期误判为过期。应用关闭时无守护进程，下次启动执行维护。迟到记录不得在清理后重建已经过期的文件。

#### Scenario: Prune only dated diagnostic files past the cutoff

- **WHEN** 在日期 D 启动，目录有 D、D−29、D−30 的两类日志、时钟回拨造成的未来文件，以及命名相似但日期无效的文件、链接和无关文件
- **THEN** 只删除日期 D−30 的本应用普通日志，D 和 D−29 保留，无关、无效、未来和链接目标不受影响

#### Scenario: Retention advances while the app is still running

- **WHEN** 应用持续打开并跨入新的本地自然日，或跨日休眠后恢复，且没有重新启动
- **THEN** 清理使用新的截止日，不依赖用户再启动应用；晚到的旧日事件不会让超期文件重新出现

### Requirement: Correlatable lifecycle and operation metadata

诊断事件 SHALL 有稳定事件名、严重级别、时间、来源和本次启动的关联标识；应用启动的版本信息、窗口和 worker 实例应可区分。前后端关键操作须能通过请求标识对应，运行被接纳后关联既有 `runId`。应用 SHALL 记录 Run 开始和明确终态、拒绝、停止请求与结果、Session 创建/删除及工作区失效，并记录可以观察到的界面加载错误、渲染退出及后台退出/重启，不记录任意 UI 输入或原始 IPC 载荷。

#### Scenario: Join frontend and backend records for a run

- **WHEN** 用户从界面发起一次 Harness 运行并完成，期间另一工作区有独立运行
- **THEN** 日志可从该操作的 `requestId` 关联到正确的 `runId`、前端操作及后端终态，不把并发运行的事件混到同一上下文

#### Scenario: Diagnose a rejected request before a run exists

- **WHEN** 运行请求因附件、配置或工作区条件而被拒绝，还未创建 Run
- **THEN** 可用同一 `requestId` 对照前端显示和后端拒绝原因，不虚构 `run.started` 或记录附件和配置原值

#### Scenario: Record a worker restart and a renderer startup failure

- **WHEN** 受控场景使后台进程退出后重启，或使窗口加载失败而未就绪
- **THEN** backend 写明已观察的阶段、来源和可用原因，重启的 worker 有新实例标识但仍同属该应用启动；未就绪的界面不记成功

### Requirement: Agent rounds, model requests and tool decisions are traceable

默认诊断 SHALL 记录每个实际 Agent loop 轮次的开始、结束及继续/终止理由，每个模型请求的来源阶段、协议、配置引用、结果、耗时、HTTP 状态和首个流事件耗时（如可测）。工具留痕 SHALL 从候选请求开始，区分解析/校验、是否实际执行、执行结果及是否已将结果送往下一模型请求；允许的字段名或数量、退出码、取消、超时、截断和安全错误类别应在适用时可查。不记录模型原始流、命令或工具结果内容。

#### Scenario: Trace a successful multi-round tool call

- **WHEN** 合成模型请求合法工具，实际执行后继续下一轮，每轮各自流式返回
- **THEN** 日志能按 Run、轮次、模型请求和本地调用 ID 串起请求、通过校验、执行、结果回传及最终停止原因

#### Scenario: A bad tool candidate is rejected without claiming execution

- **WHEN** 模型给出未知工具名、非法参数或不完整的工具 JSON
- **THEN** 诊断记录候选与拒绝的安全原因，不写原始输入，不误记实际执行；从后续事件可判断 loop 是否继续

#### Scenario: Distinguish command timeout from successful tool transport

- **WHEN** 命令执行跑到时限或返回非零退出码，工具包装器仍把结构化结果返回模型
- **THEN** 日志区分工具运输层正常、命令未成功，记录退出或超时、耗时和取消后可观察到的终止状态，不记录命令文本和输出

#### Scenario: A failed model connection or stream has a bounded diagnosis

- **WHEN** 模型鉴权失败、响应中断、解析失败或用户停止流
- **THEN** 日志标明同一请求的已到达阶段与明确结果，保存可用的协议、状态和耗时，不能漏记成只有开始，也不写原始响应/鉴权信息

### Requirement: Skill dispatch and novel writing results are traceable

默认诊断 SHALL 能按同一 Run 和工具调用区分内置 Skill 检索、资源读取或加载、所选指令进入实际模型请求、小说工具执行以及磁盘结果。日志 SHALL 仅记录已注册能力标识、资源指纹、候选数、安全状态和关联标识；请求发出不表示模型遵循 Skill。单章工具内部的只读取材与正文流 SHALL 保留各自的请求、预览和提交诊断。续写 SHALL 记录目标章和跳过已有内容的原因，不依赖固定阶段或检查点事件。

调整写章提示时 SHALL 继续使用现有 Skill 指纹、请求和正式提交关联来核实指令派发和交付；这些记录不能证明人物已经知情、作品守住了秘密或前文事实已被采纳。生产诊断 MUST NOT 为本次指引新增事件、叙事判分、人物状态、实验样本标识、原始文本或实验请求摘要。

#### Scenario: Trace discovery and use without confusing loaded resources with execution

- **WHEN** Agent 检索写作 Skill，候选不止一个，选择 `generate-novel` 后调用作品工具
- **THEN** 日志可串起候选与选中的标识、选中资源指纹、其实际发往模型的请求、后续工具执行与文件提交；不把其他候选记为已激活，不保存搜索词、生成指令或工具内容

#### Scenario: Trace rejected references and distinct chapter stream failures

- **WHEN** 合成场景触发不存在的伏笔目标、前两章落盘后第三章提前结束，或者第三章返回终止事件但达到输出上限
- **THEN** 日志能区分写入前的无效引用拒绝、未完成流和达到输出上限，关联发生失败的工具、请求或安全章节引用；不保存用户文档的原始 ID、异常正文、流事件或稿件片段

#### Scenario: Readback and drafting inside the chapter tool have separate evidence

- **WHEN** 写章工具先只读取材再流式生成正文，部分补读命中或没有匹配，随后提交或者取消
- **THEN** 日志能区分两类请求、补读命中/缺失、预览开始/结束及最终提交结果，不写查询关键词、引用片段或生成正文

#### Scenario: Whole-book continuation reports why existing chapters were skipped

- **WHEN** 第三章未成功保存而整书中断，用户重启后通过同一输入框明确继续
- **THEN** 日志可查核对现稿后的目标章、已保存章被跳过和目标章重新生成的结果，不把可继续状态当作已有提交

#### Scenario: Verify delivery without a narrative verdict

- **WHEN** 同一写章工具加载了包含知情指引的 Skill，先后出现已派发而未提交的请求与实际保存的修订
- **THEN** 现有脱敏记录仍能区分资源加载、实际派发和正式提交，不在日志中保存指引原句、角色秘密、正文片段或「符合知情状态」结论；实验评分和用量只在隔离试验侧核对

### Requirement: File commits and visible workspace revision can be compared

诊断 SHALL 记录受管理写入的类型、前提校验、成功/失败/部分提交、受影响文档的安全引用及可比对的修订标识，关联已发出的文件变更通知。前端 SHALL 记录受影响的通知序号、断档、重读结果、实际显示的修订或保留作者草稿的决定；不把通知发出当作界面已应用，也不将外部 watcher 推断为应用写入。

#### Scenario: A missed file change is diagnosable from the two logs

- **WHEN** 受控场景让后台完成小说文件写入但前端漏收该变更通知，随后检测到序号缺口并补读
- **THEN** 日志能对齐提交、通知序号、缺口、重读结果和实际应用的修订；无需读取稿件正文或会话历史即可看到问题经过

#### Scenario: Partial writes and human draft conflicts stay distinct

- **WHEN** 一批文件只有部分实际提交，或显示同一文档时作者有未保存草稿并收到了新文件修订
- **THEN** 日志分别标明已提交与未提交数量、修订/冲突和界面保留草稿的决定，不误记为整体成功或已经覆盖草稿

### Requirement: Diagnostic data is allowlisted and separate from user content

日志记录 SHALL 按事件白名单构造和校验，不接收任意消息、任意字段或将原始对象直接序列化。密钥、认证和解密资料、原始工具参数与输出、命令原文与输出、提示词、对话、作品内容、引用附件和隐藏推理 MUST NOT 进入日志；不保存用户路径、个性化标签及原始异常或堆栈可能带出的内容。诊断可保留安全标识和错误分类，独立于 Session 历史、作品和远端；删除 Session 不能通过诊断恢复会话。

#### Scenario: Sensitive fixture values stay out of both diary files

- **WHEN** 合成密钥、提示、正文、附件、命令及其输出、模型推理、路径和异常消息分别带有唯一敏感标记，运行成功与失败交替
- **THEN** 两份日志均无任何原始敏感标记，但仍可看到其请求、工具、文件或错误的安全诊断结果

#### Scenario: Reject data outside the renderer logging contract

- **WHEN** renderer 上报未注册事件、额外字段、伪造来源/标识或超限消息
- **THEN** 不写入它提供的任意内容，不改变可信来源或其他操作的诊断，正常编辑和请求仍能运行

### Requirement: Logging failures do not block the application

记录与刷盘 SHALL 异步并具有固定上界。正常写入时完整记录关键生命周期；溢出、文件不可写或清理失败不得阻塞或使业务失败，恢复后记录可知的诊断缺失数量。正常退出 SHALL 有限时的写入收尾，硬崩溃不承诺缓存内容均落盘；不得递归写失败日志或无限重试。

#### Scenario: Recover from a blocked log destination or full queue

- **WHEN** 模拟日志路径拒绝写入或大量事件超过队列上限，随后写入恢复
- **THEN** 主功能继续执行，队列不无限增长，有安全的恢复/丢弃摘要，后续日志能继续写入

#### Scenario: Flush without hanging a normal exit

- **WHEN** 应用正常退出时日志队列未空，分别模拟健康磁盘和卡住的写入
- **THEN** 健康情况下在受限收尾中写到退出事件；写入故障时应用不会无限等待或试图同步写入全部缓冲

### Requirement: Maintainer documentation explains local troubleshooting

维护者排障文档 SHALL 写明实际日志目录的来源、Windows 默认路径、两类日文件、30 天留存边界、应用关闭及硬崩溃时的限制，并说明如何按诊断编号查找两类文件。Harness 中适用的失败 SHALL 给出可复制的编号：已开始的运行使用 `runId`，启动拒绝使用 `requestId`。文档须说明不要为了排查上传原始日志或复制原始密钥配置。

#### Scenario: Locate and correlate files without a log platform

- **WHEN** 维护者拿到 Harness 运行失败或启动拒绝的诊断编号，并且能访问产生该编号的本机日志
- **THEN** 维护者可按排障文档中的 Windows 路径和命令，在两类日文件中查找相关记录，无需本地或远端日志平台

### Requirement: Book memory recall and index outcomes are traceable

后台 SHALL 为 写章工具按明确目标章取材和主 Agent 显式调用的 `book_memory_recall` 写入可区分来源的诊断终态，关联同一运行、已绑定作品和本次召回；显式工具另可关联调用。成功时 SHALL 记录已存正文证据、计划、参考资料及作者约定各自的条数，区分空结果、失败和取消。处理索引时 SHALL 区分复用、首次建立、实际持久化刷新和内存降级；读异常、格式无效和写失败 SHALL 可区分。诊断本身不得改变召回结果、写章或作者约定的提交行为。

#### Scenario: Distinguish an empty recall from an unavailable recall

- **WHEN** 两次有效召回分别有命中和无匹配，另有一次失败或取消；入口覆盖写章取材与显式回忆工具
- **THEN** 日志明确关联每个来源及结果，成功空结果的证据和约定计数均为零，失败或取消不记为成功空结果；显式工具可以按调用 ID 对照；未调用工具、未写章的首轮不产生预先召回终态

#### Scenario: Observe lazy refresh only after a successful sidecar write

- **WHEN** 首次召回建立索引，随后又在现稿未变、外部编辑以及删除来源后分别召回
- **THEN** 初建、未写入的复用和真正写入的刷新状态可区分，编辑或删除造成的来源失效可见；不会为正常初建报错或把达到缓存上限的条目称为失效

#### Scenario: Degraded index use is not a successful refresh

- **WHEN** 侧车读取被拒、内容无法解析或原子替换失败，当前 Markdown 仍然可读
- **THEN** 日志分别显示读取、格式或写入降级，仍可报告从现稿召回的正确计数；不记录成刷新成功、不阻止读取或正常写章，也不把显式约定保存失败记成成功

### Requirement: Dispatched model context identifies the book memory it carried

后台 SHALL 仅在携带非空召回结果的模型请求实际交给传输层后记录该次携带事实，区分 Agent 已调用工具后携带的工具结果与正文生成请求按明确目标章携带的取材。显式调用可复用工具结果派发与召回诊断的调用关联，不需要另建首轮自动召回事迹。事件 SHALL 关联召回与本次模型 `spanId`，有界地记录发送的类别计数、唯一来源的安全文档及修订指纹、已知的来源章序。诊断 MUST NOT 将计划、命中、开始构建请求或实际派发当作模型采用。新增事件 SHALL 沿用仅本地、worker 白名单、非阻塞写入和原有留存规则。维护者排障文档 SHALL 说明如何按 `runId`、`recallId`、`spanId` 核对这些证据及其边界。

#### Scenario: Correlate early chapter evidence with the actual prose request

- **WHEN** 受控测试让第 25 章的新会话经显式记忆工具取得第 2 章证据并交给后续 Agent 请求，独立正文请求按目标章取材时也实际携带该证据
- **THEN** 本地日志能按来源和模型 `spanId` 区分两个请求，列出的来源指纹、章序、类别和计数与请求实际携带的证据一致，独立书籍的来源不得混入

#### Scenario: Empty recall or no dispatch does not imply model context

- **WHEN** 召回为空，或有命中但因预算、取消等原因未将结果发送给模型
- **THEN** 可以看到召回的真实终态；没有对应的记忆携带事件，也不在只读补读、会话摘要请求中冒记携带

#### Scenario: A prose retry keeps distinct transport evidence

- **WHEN** 同一章在允许的断流恢复中复用已验证的召回并实际派发两次正文请求
- **THEN** 两次派发使用各自的 `spanId` 并关联原召回；若校验冲突阻止重试，仅保留已经实际派发的记录

#### Scenario: Memory diagnostics remain bounded and contain no creative content

- **WHEN** 合成检索词、约定、正文、文档 ID、标题、路径、密钥和错误原文含有独特标记，并触发召回、缓存降级及派发；同时注入越界诊断字段或模拟日志不可写
- **THEN** 两份日志无这些原始标记，worker 外来源和超合同字段被拒；每个请求最多记录 8 条去重来源明细，额外来源只计数；诊断故障不影响模型请求和作品状态

### Requirement: Delivered writing context is distinguishable from selected sources

实际构建并派发写作模型请求时，诊断 SHALL 按 Run、适用的工具调用和请求 span 区分寻找来源、准备输入、缺失或预算原因、投影和最终派发；只基于实际送交传输层的内容记录类别、允许的模板标识或指纹、必需／可选计数及有界脱敏引用。不得把计划纳入、未派发页、被省略的原文或搜索命中记为已派发，派发也不证明模型采用。有效存在的来源不得因没有投影而标为空。主 Agent 已写好资料的直接提交没有生成子请求，不得生成子请求的预算或上下文派发证据。不得记录原始 System、提示、作者要求、文稿、摘录、工具输入输出及未经脱敏的引用。

#### Scenario: Distinguish prepared sources from actual chapter dispatch

- **WHEN** 写章选择数项材料，部分被裁减或请求派发前因预算失败；另一次普通请求直接提交主体 Markdown
- **THEN** 只在实际流式请求记录传输层收到的资料，未派发及直写均无生成子请求派发证据。材料和文本本身不进入日志

### Requirement: Malformed Messages tool arguments and a bounded retry are traceable

后端诊断 SHALL 记录外层 Messages 不可解析工具参数的有限结构：消息结束状态、经白名单归一化的 stop 类型、解析失败分类、问题块索引与数量、收到的参数分片计数以及可用的缓冲字节数，并记录被限额省略的条数。同一逻辑轮的重取 SHALL 可通过 Run、轮次、尝试序号和原／新请求标识关联。不记录原始分片、JSON 异常中的内容、作者原话、稿件或凭据；不得把初次拒绝表示为执行、文件提交或成功回执。

#### Scenario: Correlate a rejected batch with the only successful attempt

- **WHEN** 已结束的 Messages 响应有坏工具参数，重取成功并实际执行工具
- **THEN** 可区分第一次的拒绝及结构计数、第二次的派发和唯一有效的工具执行／提交；同 Run 和逻辑轮下有两个请求标识，坏批次的候选没有工具执行事件

#### Scenario: Sensitive fixture data stays out of retry diagnostics

- **WHEN** 合成坏参数和重取请求含可识别的敏感标记，或坏批次超过记录条数限制
- **THEN** 两份日志均无原始文本或密钥，后端保留有限元数据与遗漏数量；仍失败或取消时可定位最终边界，不伪造成功与写入证据

### Requirement: Story edit intent and completed book edits are diagnosable separately

后端 SHALL 能用已有的 Run 和调用关联区分已知的计划／方案、实际工具动作、单项成功或失败、现稿证据及业务结果，不需要登记或语义裁决事件解释直写。模型声明、计划、能力发现、已送达的 Skill、目录写入及 Run 正常结束不构成其它交付的证据。受管批次 SHALL 记录允许的结果类别和脱敏目标关联，可用实际提交事件与回执核对哪些项写入、哪些无需写入、哪些仍未完成。不为诊断而对每次作者输入添加意图分类器。

当明确更新相关资料以反映已写情节时，相关场景的提交与资料实际更新 SHALL 可各自核对；一方提交不得冒充另一方。诊断记录实际使用的安全类别、计数、脱敏关联和允许的修订引用，不保存作者措辞、搜索词、方案全文、剧情、提示或原始参数。原文核对通过稿件和正常受管读取完成。

#### Scenario: Audit a mixed batch with a committed note and a conflict

- **WHEN** 一份资料提交，另一项因当前修订不匹配而失败
- **THEN** 同一 Run 与调用可用实际提交及回执复核每项结果，冲突没有提交，无需范围裁决事件，诊断不含稿件

#### Scenario: A chapter catalog write is not a chapter or a synchronized note

- **WHEN** 计划或目录已提交，但正文未派发或写失败；另一次正文保存但关联说明调整未提交
- **THEN** 可分别核对目录、正文与资料的实写以及缺项，不把活动或目录改动算成其它目标的成果

#### Scenario: Distinguish one local commit from a completed relocation

- **WHEN** 同章搬移只提交旧段删除，补入候选未提交或被版本、锚点或范围校验拒绝
- **THEN** 通过现有 Run、调用、提交和任务结果能够核对哪部分成功、哪部分仍待处理；不把一次提交记为完整搬移，不记录稿件、作者原话或原始工具参数

### Requirement: Model request budget is traceable at dispatch

后台 SHALL 在最终请求体交给传输层时按现有关联记录模型能力来源、上下文窗口、声明或兜底的最大输出、实际请求用途、有限选档依据、最终输入估算和实发输出限额。选档依据与能力来源各自独立；不要求报告已移除的整书登记、指南门控或恢复阶段。预算阻塞且没有派发时不产生派发预算事件。适配器明确派发非思考设置时 SHALL 能核对此设置。记录不是远端确认、实际用量或模型有效上限。只允许有界数值、枚举与安全关联字段，不记录密钥、端点、请求响应原文、原生思考、工具内容或文稿。

#### Scenario: Trace the budget that was actually sent

- **WHEN** 普通主请求或长正文请求按配置约束调整预算后派发，另一个请求装不下必要输入而未派发
- **THEN** 实发 span 能核对实际输入估算、额度、能力来源和用途；未派发只留失败原因，不存在伪造的派发事件

#### Scenario: Correlate planned input and actual output with the sent request

- **WHEN** 不同用途的两条请求使用供应商声明额度和兜底额度，并在受控端点捕获最终请求体
- **THEN** 日志可按请求 span 区分额度来源和用途，记录的实际输出限额与三个既有协议各自的请求字段一致，最终输入为传输前估算而非实际用量

#### Scenario: Do not log a dispatch or leak content when a budget is blocked

- **WHEN** 一条请求因必要上下文预算不足而未派发，另一条含合成敏感标记的请求派发或能力查询降级
- **THEN** 未派发请求不出现派发预算记录；日志不包含提供方响应文本、密钥、地址、工具内容或作品标记，原有日志失败不阻塞应用的行为不变

### Requirement: Trace model connection retry attempts and their terminal boundary

诊断 SHALL 区分应用回调错误、响应头前的连接故障、获知重定向或其他 HTTP 状态后的拒绝，以及已有的响应头后流终态。每次实际派发 SHALL 有唯一 `spanId` 和对应的预算记录。连接补发 SHALL 关联该出站请求的首发 span、同一 Run、逻辑轮或写章调用，并记录有界的尝试序号、失败阶段、固定原因、耗时及可取得的 HTTP 状态。现有坏参数、触限和流恢复的因果关联仍用于各自的请求。

诊断 SHALL 区分重试决策、实际派发、退避中取消或到期、核对阻塞与次数耗尽。只有实际交给传输的请求有派发预算记录。正式稿件仍由匹配的工具回执与已提交修订证明。可接受字段为有限枚举、数值和安全关联标识；URL、跳转地址、原始异常、请求或响应内容、凭据及稿件 MUST NOT 进入日志。会话和错误反馈 SHALL 使用固定的安全描述。

#### Scenario: Trace every actual transport attempt on the same request

- **WHEN** 同一主 Agent 逻辑轮或写章调用先遇到五次响应头前暂态失败，第六次合法完成，另一例第六次仍失败
- **THEN** 六次实际派发均有独立 span 并关联首发，可以按实际预算、失败阶段和终态重建顺序。失败尝试的提交数为零，成功提交归属于完整结果，耗尽场景可以核对终止原因

#### Scenario: A considered retry never acquired a dispatch record

- **WHEN** 系统决定退避，但在补发前遇到取消、绝对时限或写章版本冲突；对照例在收到重定向状态后拒绝继续
- **THEN** 终止原因和已实际派发的尝试仍可定位，未派发的尝试没有预算派发记录。重定向只保留安全状态，原始异常、URL、跳转地址和合成内容标记未留存

### Requirement: Trace the GenAI stream end and bounded empty-stream replay

GenAI 请求诊断 SHALL 在可观察时区分 EOF、`[DONE]` 和读取异常，并独立记录适配器识别到的终态类别与模型输出进度。缺少有效终态、明确触限、其他供应商拒绝或未完成、格式错误、取消和本地超时 SHALL 保留各自分类。HTTP 成功、首事件或零增量计数 MUST NOT 代替协议终态或模型输出判定。

小说主 Agent 的无输出断流恢复 SHALL 关联同一 Run、逻辑轮、触发恢复的失败 span 和实际派发的新 span。诊断 SHALL 区分恢复决定、实际出站、因取消、到期或额度而未出站，以及最终归类。未出站的恢复 MUST NOT 产生新派发预算记录。每次实际派发使用独立 span，可在该 span 下核对随请求交给传输层的前序工具结果。日志只使用固定枚举、有界计数、耗时与安全关联标识。请求和响应内容、正文、原生签名、思考、工具参数与结果、附件、端点和凭据 MUST NOT 写入诊断。

#### Scenario: Correlate the actual failure and replacement attempts

- **WHEN** GenAI 响应以 EOF 或 `[DONE]` 无输出结束并补发成功，且另一个场景在断流前已进行响应头前连接补发
- **THEN** 可分别核对流结束方式、无终态、输出进度、实际断流的原 span、补发的新 span、各次派发预算及最终结果。前序工具交接随实际出站记录，且没有重复的实际工具执行或提交

#### Scenario: Distinguish a blocked replay from an actual dispatch

- **WHEN** 评估恢复后在出站前取消、到期或已无派发额度，或者对照流报告读取异常、已有输出或明确触限
- **THEN** 可定位原请求和真实分类，未出站的恢复没有新派发预算记录，原始流及敏感字段均未留存

### Requirement: Distinguish explicit provider output limits across protocols

后台 SHALL 根据协议的明确终态记录供应商触限。Messages 需要有 `message_stop` 及 `max_tokens` 停止原因，Chat Completions 需要明确的 `finish_reason: length`，Responses 需要明确的 `response.incomplete` 及 `incomplete_details.reason: max_output_tokens`。终态诊断 SHALL 区分明确触限、缺少有效终态的断流、其他供应商未完成原因、输入超限、本地篇幅保护、取消和超时。HTTP 成功、首事件、可见输出有无、实发额度和实际用量均不能代替明确的供应商终态。分类 SHALL 保留后续恢复需要的协议、请求类别及有限原因，恢复资格仍由相应工作流决定。截断批次 MUST NOT 执行工具，截断文字和原生参数 MUST NOT 作为合法工具、正文或提交证据持久化。

#### Scenario: Identify explicit output limits separately from other request stops

- **WHEN** 本地协议夹具分别返回三种明确触限终态、其他 Responses 未完成原因、无终态的断流、输入超限、本地超时或取消，且部分响应含已开始的工具块；另一夹具在本地触发 Writer 篇幅保护
- **THEN** 终态按实际协议及触发来源分类，以相应的请求关联标识可查；截断批次无工具执行与提交，未满足恢复资格的分类不记为续接派发，日志无原始响应或工具参数

### Requirement: Distinguish writing checkpoints and execution windows from manuscript commits

后台 SHALL 按同一 Session 和用户可见 Run 关联内部执行窗口的开始、结束及接续结果，并用白名单中的有限标识和状态关联写作单元的检查点确认、剩余工作接续、正式写入和终止原因。继续原活跃 Run、作者停止、后台中断和作者明确发起的同会话续办 SHALL 可区分。新窗口不能记为新的用户 Run。停止或实际应用／后台中断后的自动派发 MUST NOT 被记录为合法接续。作者明确续办时 SHALL 使用本次 Run 的关联身份，并能判断检查点是按现稿复用、因修订变化失效、还是未取得。

检查点与生成片段 SHALL 只用有限类别、计数、安全的作品及请求关联标识核对。私有检查点保存、范围缩小和接续执行窗口 MUST NOT 作为作品提交证据，正式稿件仍用实际工具回执及文档提交的修订核对。诊断 MUST NOT 存放私有草稿或缓存的内容、绝对路径、可直接回读的存储定位符或原始输出。旧日志可缺少这些关联事件，MUST NOT 因缺少事件推定为未执行或已提交。

#### Scenario: Follow generation across windows before the chapter is committed

- **WHEN** 长写作在一个活跃 Run 内经过多个有界窗口，写章请求先记录可恢复的私有片段，随后完成余下段落并正式保存
- **THEN** 诊断以同一 Run 关联窗口、请求及有限检查点事件；仅匹配实际工具回执和文档提交的正式修订证明写入，未提交片段不被记为落盘稿件或业务完成

#### Scenario: Tell an active continuation from a new author-authorized resume

- **WHEN** 一个有未提交检查点的 Run 被作者停止或因应用／后台终止而中断，作者之后在同一 Session 明确继续；对照用例没有继续指令或所用现稿修订已改变
- **THEN** 记录能区分旧 Run 的停止或中断、实际收到明确续办后的新 Run 及检查点的核对结果；无继续指令时没有恢复派发，旧修订失效不记为成功复用或写入

### Requirement: Narrowed output-limit continuation is traceable without content

后台 SHALL 以同一 Run、逻辑轮或写章单元、适用工具调用及原／新请求 span，关联明确供应商触限、本地时限、实际恢复决策、派发和最终结果，区分主 Agent 请求、写章或其他工具请求。未实际恢复派发不得标作新请求。原请求和实际续接各自的额度、可用总时限及原因可由真正的派发和结束事件核对；坏 JSON、再次触限、重复无进展、撤销或冲突、取消保持各自分类，不依赖整书的登记或指引阶段。

在可观察时 SHALL 区分响应头、首事件、有效载荷推进及实际超时阶段，保留有限耗时、推理设置及计数。没有可观察的阶段就不推断。网页原文或摘录实际送达时 SHALL 能用不含原始链接或网页内容的来源标识核对；只携带可回读链接不计为原文送达。继续保留正文完整片段与正式提交的独立诊断。日志 SHALL 区分明确的供应商额度耗尽、限流、鉴权和传输失败；仅在有确切分类时记录，不保存原始响应、账户资料或凭据。评估、流推进或恢复派发都不证明写入；使用实际受管提交和回执验证。仅使用白名单内的类别、有界计数、耗时与安全关联，不记录原始请求、响应、参数、提示、思考或稿件。

#### Scenario: Distinguish original timeout from a provider stop on recovery

- **WHEN** 主请求进入成功流后到达本地总时限，后续使用新 span 实际派发的续接收到明确长度停止
- **THEN** 原 `timeout` 和后续 `output_limit` 分别可核对，也能识别无续接派发的对照；两次都未执行的工具不计为提交

#### Scenario: Trace a managed write after successful technical recovery

- **WHEN** 首个模型响应明确触限，有限续接返回完整工具调用并实际保存一个独立项
- **THEN** 原请求、续接预算、工具和新修订的提交可按相应关联核对，原截断候选没有执行。没有旧范围核验、控制参数上限或指南激活证据

#### Scenario: Observe progress signals without inferring provider behavior

- **WHEN** 一个可计时的请求返回头、事件及部分内容后超时，或已结算的大工具往返被裁减
- **THEN** 可按已观察的安全耗时和计数区分推进、时限、裁减和真正的派发，不把事件、字节或估算等同于供应商用量或稿件写入

### Requirement: Trace insertion validation and local prose patch outcomes without content

正文插入、定点补丁和资料短文修改 SHALL 用实际工具调用关联通常的参数解析、修订与唯一锚点的执行结果、取消、失败和正式提交。章生成的断流、触限和失效版本各自可辨。进入执行前的参数拒绝与进入工具后的修订、锚点、I/O 失败 SHALL 可区分；不要求记录已废弃的范围登记或强制语义审校，也不能将其缺席猜作失败。若可定位的稿后修改实际执行，只以该次调用和版本化回执判断结果，不以工作笔记或候选判成功。结构不改变时无正式提交。不得记录锚点原文、实际替换、正文、提示、原始参数、输出、内容衍生片段指纹或凭据。

#### Scenario: A stale revision is neither rejected JSON nor a semantic verdict

- **WHEN** 参数解析成功并进入工具，但目标稿件改版；另一次参数不符 schema 未进入工具
- **THEN** 日志区分版本冲突、参数拒绝和另一例实际提交，关联同一调用的现有安全诊断，不出现稿件文本或虚假审校事件

### Requirement: Correlate projected tool context to actual request dispatch

后台 SHALL 按 Run、轮次和实际模型请求 `spanId` 关联主 Agent 的总输入估算、实发输出上限、本轮新携带与历史保留的可重读体积估算和投影计数。工具结果与业务诊断 SHALL 区分完整携带、只携带投影或引用，以及未携带，不能把内部结果准备好等同派发；携带记忆的来源和计数以出站内容为准。估算 MUST NOT 伪装成供应商 usage，派发 MUST NOT 伪装成对端收到、模型采用或稿件落盘。只沿用本地白名单记录安全标识、类别和计数；MUST NOT 记录正文、引用摘录、提示词、搜索词、原始参数或结果、供应商原始响应、隐含推理或密钥。

#### Scenario: Diagnose a projected read without disclosing payloads

- **WHEN** 一个工具结果只部分出站或退为引用，同一 Run 另一结果因容量或取消未派发；夹具在出站前后的载荷中放入敏感标记
- **THEN** 诊断能与捕获的实际请求及预算核对，并区分发送体积及未派发；不会给未派发结果记送达，也不把被省略的记忆内容算作携带；日志不含标记或任何原始载荷

### Requirement: Trace delegated task lifecycle and report dispatch without content

本地诊断 SHALL 用父 `runId`、脱敏任务标识、子任务 lane 和独立模型 `spanId` 关联委派接受、模型请求实际派发与终态、子任务终止、等待结果及报告携带。记录有界的计数、额度、耗时、原因类别和安全关联字段；SHALL 区分已启动与实际派发、等待到时与子任务截止、报告已准备与完整派发。输入估算、实发输出上限与供应商 usage MUST NOT 混用。报告派发不证明模型收到、采用或作品已写入。

诊断 SHALL 能按 Run、lane 和工具调用标识从开始与终态核对主、子 Agent 的书内读取与网页查询区间；首次成功工具结果和对应文本实际派发 SHALL 可区分。父请求交接 SHALL 区分仅状态或引用、进展摘要实际派发、终态摘要实际派发、详细页投影和完整报告派发。摘要派发 SHALL 关联承载它的父模型 `spanId`；附有详情的报告不得因为摘要已派发就记录为全文已派发。未派发、取消、预算省略和重复更新不得重复计入。作品提交仍独立核对 `workspace.document.committed` 及写入回执。

规划联网取材诊断 SHALL 以有界的必查点状态计数、原因类别和安全关联标识区分报告仍有必查点待查、全部已答收束与未证部分收束；SHALL 能与同一任务实际查询和 `task.finished` 对照。发现就绪与主请求实际派发 SHALL 分开记录；发现级实际派发 SHALL 能按同一 Run 的任务、脱敏发现标识和父模型 `spanId` 关联实际携带了原文短摘的请求。只带索引、投影省略、派发前取消或相同条目的重复派发不得算作新发现交付。

规划子任务的本地诊断 SHALL 能按同一 `runId`、`taskId` 以及适用的 `callId`、`spanId` 和脱敏发现标识，分别核对任务接受、首次网页正文派发给子请求、首次报告尝试、首条有效发现被接受、首次携带该发现原文的主请求实际派发及任务终态。首条发现可在单个必查点仍待查时就绪，不能用首次摘要、任务完成或首个抓取成功的时间代替。既有事件足够时优先复用，不为观测新增模型调用。

首报前的网络搜索、首次或重复实读、失败与本地回看 SHALL 可区分。使用有界计数和结果类别区分引用失配、仅索引、重复证据与新条目；无报告、尝试但无有效证据、已保存未派发和未观察到采用不得合并。没有首报或派发时对应时间保持缺失，不写零耗时；日志不完整时结论保留未知。诊断不得记录原始来源定位、必查点内容、未证原因原文或调查反馈文本。

子任务发现归因 SHALL 只记录真实提交对应的安全关联字段：`runId`、`taskId`、调用、脱敏文档标识、类型、`revision` 及适用时的脱敏发现标识。准备、无变化、失败或未提交写入 SHALL 与真实提交区分；最终留存 SHALL 以对应的实际保存修订核对，不以曾写入一次代替。原始出处、段落定位短句及结论 MUST NOT 进入日志；无归因不能证明没有采用。

对要求官方依据的规划取材，诊断 SHALL 允许以既有安全标识、有限枚举与计数区分来源性质（第一方目标命中、二手、未确认）、适用性、合规候选与明确答复。SHALL 能分别核对首次任意保存与首次合规候选对应的就绪、实际携带短摘的派发和确认落盘；同一发现的本地回看、索引、重复报告和再次确认不产生新的首证或采纳。逐点反馈只记录汇总状态变化和缺口类别，不记录点名、提示或自由文本。搜索服务失败、无匹配、抓取失败、仅有线索、重复实读和本地原文回看 SHALL 可区分，支持分开统计首证前后的工作量。

已有主请求中，诊断 SHALL 能区分发现就绪时的在途模型请求、下一次考虑该发现的请求组装机会、因预算或仅索引延期、未真正发出和实际携带短摘派发。用既有或脱敏的请求关联字段核对组装与实际派发，不能用派发时间倒推组装时一定已可见。重叠区间不得重复累计；没有下一请求、父 Run 结束取消和日志缺失 SHALL 分开表示。不得为了打点发新请求、探测网页或改变父子调度。

脱敏汇总 SHALL 分开按不同任务和不同发现核对任意归因、合规候选归因和经复核的官方贡献。最终保留以可关联到同一真实提交和最终修订的归因为准；域名命中、主 Agent 自行阅读、双方共用链接、旧式 URL 归因或只有候选标签不能单独证明官方贡献。来源和版本是否真正支持成稿由受控夹具或隔离的本地复核判断，不从诊断推断。缺少复核时保留未核实状态。日志 MUST NOT 记录目标主机列表、网页域名、原始定位、版本原文或复核内容。

这些事件 SHALL 遵循既有白名单和留存策略，MUST NOT 记录任务说明、报告、引用原文或 URL、引用摘录、候选文字、原文、文件路径原文、搜索词、隐藏推理、原始模型响应、工具参数、工具结果或凭据。主、子、写作请求与选材请求诊断 SHALL 可区分，不扩大任何协议的恢复资格。

#### Scenario: Compare actual overlap and separate stop reasons

- **WHEN** 同一 Run 两个子任务实际并发派发，父继续独立工作；一次等待先到时，之后一条子请求明确触限或超时
- **THEN** 能分别把两条子请求与各自的开始、实际派发、终态及父请求关联，从在途请求核对重叠，区分等待截止、明确触限、流中断、取消与超时，不以已发任务 ID 证明请求并发

#### Scenario: Correlate concurrent lookups with actual progress handoff

- **WHEN** 父 Agent 的网页查询或书内读取与子任务的查询有实际重叠，父请求先收到子任务进展摘要，随后收到终态摘要并选择是否修改文档
- **THEN** 日志能按 lane、任务标识和时间核对真实查询区间、按 `spanId` 区分两次摘要的实际交接，并独立关联是否实际提交；不会把任一摘要记为有详情的全文派发，也不保留摘要、查询词或来源原文

#### Scenario: Correlate an adopted finding with a real saved revision

- **WHEN** a main Agent uses a source from an actual child handoff in a committed cited paragraph, with private markers in the source, quote and report
- **THEN** the safe adoption observation joins the task and revision to the workspace commit; the source, quote and report are absent from diagnostics and receipts, and a failed write has no adoption event

#### Scenario: Log projected status separately from a delivered report

- **WHEN** 报告中有敏感夹具标记，第一次仅状态装得进父请求，后来完整报告实际派发
- **THEN** 前一次只可见状态或延迟，后一次才有对应父模型 `spanId` 的报告派发证据，重复等待不产生第二次完整送达记录；日志和会话回执中没有报告或标记

#### Scenario: Distinguish planning evidence readiness, dispatch, and completion

- **WHEN** a child has a usable evidence item but still has a required point pending, the parent receives only an index at first, and the child later resolves or reports the missing point before a parent request carries the excerpt
- **THEN** safe diagnostics distinguish first readiness, pending versus answered/partial closure, and actual excerpt dispatch; subsequent read activity can be compared against that closure, and the earlier index is not counted as source delivery

#### Scenario: Join a dispatched planning finding to the final retained work

- **WHEN** a dispatched finding is optionally attributed on a successful cited write and a later revision retains or removes that passage
- **THEN** the observation can be joined by safe Run, task, finding, call, document and revision identifiers, with only retained findings counting in the final saved work and no source or passage text in the events

#### Scenario: Trace an early finding independently from the final answer

- **WHEN** 唯一必查点仍待查，子任务通过本地回看定位到原文后先提交证据，主请求先只带索引，之后才带原文，最后用同一发现结清必查点
- **THEN** 可以分别核对首次实读、回看、阶段证据就绪、首次实际派发和终态；回看不算网络抓取，索引不算交付，结清不算第二条新发现，事件中没有原文、定位或任务内容

#### Scenario: Explain missing first delivery without inventing zero latency

- **WHEN** 一个子任务只发生网络失败和重复抓取直至被取消，另一个尝试报告但原文定位失配，第三个已保存证据而父 Run 在交接前结束
- **THEN** 完整的受控记录能区分没有尝试、没有有效发现、有效发现未派发，保留各自的终止原因；未发生的时间点不计为零，不能据此声称主 Agent 忽略了证据

#### Scenario: Separate first saved lead from first qualifying delivery

- **WHEN** 某任务先保存二手资料，再得到同版第一方候选，之后用相同 ID 结清；另一任务只有线索就结束
- **THEN** 可分别核对首条任意发现和首条合规候选的 ID 及就绪、派发时间，后者不以先到线索代替；只有线索的任务没有合规时间。状态变化不算新增发现，来源主机、版本、搜索词和必查点原文不出现在日志中

#### Scenario: Distinguish an in-flight request from a missed handoff opportunity

- **WHEN** 首证在一个长父请求期间就绪，下一次组装只容纳索引，再下一次组装的请求未发出，之后才由主动回读派发短摘
- **THEN** 可以核对在途时间、首次考虑该证据的机会、预算延期和真实派发的不同阶段；只有最后一次计交付。在组装之后、派发之前才就绪的条目不得归为该次预算遗漏

#### Scenario: Distinguish cancellation during generation from more searches

- **WHEN** 子任务交付多条发现后有一个子模型请求持续在途但未再启动网页工具，父 Run 在下一次父交接之前结束
- **THEN** 记录保留仍待查的计数、实际查询结束、在途子请求取消和父 Run 结束，从未派发的条目不计作送达；无后续主请求不同于预算省略，缺失终止事件时不得推断正常完成

#### Scenario: Do not count a retained community citation as official research

- **WHEN** 两个子任务均有带原文的发现保留在最终修订，其中一个只有二手资料，另一个有经独立核实的官方依据；另有父 Agent 自行查到的官网链接，且一个早先带归因的段落被移除
- **THEN** 汇总计两个贡献任务、一个有经核实官方贡献的任务，不计被移除的段落或父 Agent 自行阅读为子任务成果；未提供独立复核时只报告可观察的候选与归因，不从提交次数推断官方质量

### Requirement: Trace the resolved thinking option at model dispatch

内置配置的每次 Harness Run 实际请求 SHALL 通过派发事件记录作者选择、最终序列化的思考选项和映射状态，并可按 `runId`、`spanId` 及用途关联。记录 SHALL 区分省略可选字段的模型默认、显式档位和显式关闭。记录只使用已注册的有限选项 ID、分类与安全关联字段。供应商传回的任意值、端点、凭据、请求响应内容、提示、附件、原生思考和稿件 MUST NOT 进入日志。派发事件反映本地传输交接，响应和业务结果由各自事件核对。

#### Scenario: Correlate the selected and dispatched option

- **WHEN** 一个 Run 用同一支持档位派发普通请求、读回和恢复，另一个 Run 的作者选择模型默认值或显式关闭思考
- **THEN** 每次派发都可通过请求标识核对用途、作者选择及实际派发选项。模型默认、显式档位和显式关闭可区分

#### Scenario: Keep dispatch evidence separate from results

- **WHEN** 一个请求已派发后服务端拒绝或连接中断，另一个请求在派发前被拒绝
- **THEN** 前者各自保留实际派发和终态，后者只记录拒绝。日志不含请求、响应或其它内容

### Requirement: Distinguish optional guide selection from dispatch

默认诊断 SHALL 能区分工作流 Skill 与可选指南，按 Run、适用的工具调用和实际模型请求标识关联选用、关闭、空白、不可用、预算跳过和随请求派发。新事件只允许五篇正文指南及 `outline-template` 的固定 ID、来源类别、指纹、有界估算和数量、状态枚举及既有安全关联。区分总开关关闭与单篇停用，关闭时不为诊断读取或计算指南正文指纹。旧版五类素材 ID 不作为当前模板派发的证据。不得记录指南正文、草稿、任意文件名与路径、完整提示、作品内容、模型回复或凭据。

只有请求实际交给传输层时 SHALL 记录该次随请求派发的篇目，区分首发与补发。读取、试装、编辑预估、短 Skill 已应用或工具成功不证明指南送达。派发不能证明供应商接收、模型遵循或稿件提交。

#### Scenario: Trace partial inclusion and a retry

- **WHEN** 某次写章只附加了一篇自定义指南，另有关闭、空白、不可用与预算跳过的篇目，且发生连接补发
- **THEN** 通过实际请求标识分别核对两次派发的一篇及其来源和指纹，跳过项原因可辨。记录不含原文，补发不产生重复业务提交

#### Scenario: Distinguish disabled and unsent attempts

- **WHEN** 总开关关闭后仍使用工作流 Skill，或预算试算后在出站前取消请求
- **THEN** 可区分总开关关闭和正常工作流派发，两种情形均无指南实际派发证据

#### Scenario: Trace one template from two eligible calls

- **WHEN** 同批既加载整书 Skill 又显式请求大纲模板，两个来源均有效，下一主请求实际发出且模板装得下
- **THEN** 该请求按实际 `spanId` 只有一条 `outline-template` 派发记录，可通过 `runId` 和有效的 `callId` 核对来源。后续写章请求没有该模板的派发记录。若原请求补发则按新的实际请求标识另记一次

#### Scenario: Distinguish a missing template from an omitted tool result

- **WHEN** 仅有的大纲读取被省略，或读取实际保留但模板单独停用、不可用或预算不足
- **THEN** 前者沿用工具省略记录，不产生模板派发记录。后者可按实际请求区分相应跳过原因，不记录模板正文，不把大纲读取或提交当作模板派发

### Requirement: Trace chapter plan matches and disclosure without exposing manuscript text

Writer SHALL 通过本地脱敏诊断按 Run、工具调用、目标文档、适用修订和实际模型请求区分大纲取材方式、伏笔与词典阶段、准备、过滤、预算省略和派发。至少能分辨章节标记或链接、情节点、章号与唯一章名临时匹配、普通摘要、未命中、歧义或失效，以及可见线索、适用推进、计划回收、无可见分段或未到披露时机。编排和写章可选指南的派发仍独立核对。

仅实际交给传输层的输入 SHALL 计入相应请求的派发结果。重试按不同的实际请求标识记录，保留原调用和恢复关联。继续使用现有白名单、有界枚举、计数、允许的指纹与脱敏引用，不记录用户原文、章名、词典条目、秘密、工具参数、原始路径、配置、凭据或请求体。记录失败不影响原任务。缺少证据时不能推断没有派发，实际派发也不能证明模型采用或稿件提交。

#### Scenario: Distinguish a match from the content sent

- **WHEN** 本章规划成功定位，三项可选资料分别因未到披露点、卡片无法分段和预算不足被跳过
- **THEN** 可核对规划的匹配方式和各项跳过原因。仅实际装入且派发的部分具有对应出站证据，不能将隐藏、缺段和预算省略统一报为没有资料

#### Scenario: Explain a missing match without exposing the candidate

- **WHEN** 旧表章号与章名冲突，或当前章节只有已经失效的关联
- **THEN** 可区分冲突、失效与没有规划。没有整段兜底派发的虚假记录，日志不含候选内容、原始 ID、标题或秘密

#### Scenario: Account for cancellation, retries and actual saves

- **WHEN** 某次准备后在出站前取消，另一次写章从网络补发或分段恢复中完成并提交
- **THEN** 取消的准备没有对应的派发记录。每次实际交接按独立 `spanId` 与预算、来源及指南状态核对，按 `runId`、`callId` 与提交事件关联。多次交接不能算成多个已交付章节

### Requirement: Trace web lookup outcomes separately from model transport and source dispatch

对于每次实际发起传输且在工具内观察到终态的 `web_search` 或 `web_fetch`，worker SHALL 在执行处尝试记录一次 `web.lookup_finished`，关联 Run、调用、发起模型请求和适用的子任务。事件 SHALL 只携带既有安全关联字段、限定工具名、有限结果类别、实际可见的网页状态码及可观察的响应字节截断标志。类别 SHALL 区分候选、无匹配、验证页、未知结果页、HTTP 状态错误、类型不支持、无正文、可读正文、超时、I/O 失败和取消。网页状态 MUST NOT 借用模型 HTTP 状态或由异常文本猜测。

执行终态、工具结果派发和网页正文派发 SHALL 可分别核对。该事件 MUST NOT 包含搜索词、URL、域名、头、原始参数、摘要、网页或书稿内容、凭据、异常消息及其任意自由文本副本。诊断失败 MUST NOT 改变工具结果、重试或取消行为。

#### Scenario: Join a failed search and a later successful fetch by call rather than model status

- **WHEN** 主 Agent 的模型请求返回 200，搜索实际收到 429，子任务随后成功抓页并在后续模型请求中收到正文
- **THEN** 维护者可按 Run 和各自 `callId` 分别查到搜索状态、抓页状态与子任务归属，并通过 `tool.result_sent` 和 `web.source_dispatched` 核对接收请求的 `spanId`；模型的 200 不能覆盖网页的 429

#### Scenario: Preserve the boundary of the observed response

- **WHEN** 一次请求在收到响应之前失败，另一次收到 200 后读流失败，还有一次只因字节上限而停止读取
- **THEN** 首次没有网页状态，第二次可同时保留 200 和失败类别，第三次能识别响应截断；均不能据此推断跳转链、模型预算裁剪或正文已经交付

#### Scenario: Count executions even when a result is not dispatched

- **WHEN** 一个调用在执行前被拒，一个启动后未进入传输，另一个完成网页请求但结果未派发，最后一个成功结果在历史中重复投影
- **THEN** 前两者无网页执行事件，后两者按各自实际请求各记一次；未派发不记为实读，重复投影不增加网络尝试数

#### Scenario: Accept only bounded web diagnostics

- **WHEN** 查询、响应、异常和引用带唯一敏感标记，或事件使用未知类别、非法状态码、额外字段或非 worker 来源
- **THEN** 合法事件只保留白名单值，非法事件不能写入；敏感标记不进入两路日志，停用或写入诊断失败时调用行为不变

### Requirement: Preserve and correlate planning investigation budgets and terminal handoffs

诊断 SHALL 能按同一 `runId`、`taskId` 区分规划取材和普通任务，记录本次规划委派的逻辑轮次额度、已用逻辑轮数、终态和真实终止原因。按 `turn` 区分任务内的逻辑决策，按实际 `spanId` 统计模型派发；不得用工具数、`attemptedRequests`、计时或输入估算代替逻辑轮数或供应商用量。等待范围、等待到时、子任务到限、主动部分交付、请求失败和用户停止 SHALL 分别可辨。既有诊断缺失时保持未知。

诊断 SHALL 能串联子终态、实际交给主请求的终态状态或摘要、必要条目、写入结果交接、生成决定所对应的主请求及首次正文请求。无报告的终止应能确认只送达了状态和原因，不能虚报摘要或完整报告。需要定位的主请求与工具调用沿用 `spanId`、`callId`，正式写入另按 `workspace.document.committed` 与修订核实。日志 MUST NOT 记录调查问题、必查点名称、搜索词、网址、原文、提示、原始工具参数、结果、配置或凭据；不将交接等同于模型实际采纳。

#### Scenario: Count a recovered turn and a new assignment separately

- **WHEN** 一项第 N 轮经历合法的同轮补发后仍因额度结束，主 Agent 随后显式补派另一项
- **THEN** 第一项只计 N 轮，派发按各自 `spanId` 可查；终态带 `task_budget` 和实际任务状态，新 ID 的首轮与旧任务分开。单次等待到时不能成为任一任务的终止原因

#### Scenario: Distinguish terminal delivery from the start of writing

- **WHEN** 旧进展已送、终报迟到，另一任务无报告失败，随后主 Agent 修订规划并发起首章
- **THEN** 可区分真正携带各项终态和相关结果的主请求、提交及回执交接、选择写章的请求和 `lane=draft` 的实际派发。仅交状态、索引、同批较早调用、投影省略或未发请求不算已取得相应内容
- **AND** 必要时只在合成夹具内核对实际载荷。缺字段、旧日志或缺事件不能推断已完成、无调查或提前进入正文

### Requirement: Retain valid GenAI child completions with the full worker envelope

在正常的诊断通道中，合法的绑定小说 GenAI 子请求 `model.finished` SHALL 能在包含 `taskId`、`workerId`、请求身份、逻辑轮、连接与流指标的实际字段组合下通过既有白名单并关联原派发。缺失的可选指标不占用无意义的键，实际为零的合法计数仍保留。MUST NOT 放宽字段白名单、32 键上限或内容保护；诊断失败不得改变任务行为。

#### Scenario: Successful child request with no chapter text counter

- **WHEN** 用本地 GenAI 服务返回正常完整工具回复，worker 产生的可选 `textChars` 无值，主进程追加 `workerId`
- **THEN** 同一子请求派发有且只有一条可核对的成功结束记录，保留 `taskId`、`spanId`、协议终态与已有的流进度，主请求记录仍可用。不用 HTTP 200 或后续工具执行推导成功

#### Scenario: Preserve meaningful zeroes and rejection boundaries

- **WHEN** 分别观察确有零字符的指标、取消、超时与不完整流，并在负例提交未知字段或超过 32 个实有键的记录
- **THEN** 合法零值不丢失，异常不变为成功，未知字段和超限事件仍被拒绝，不保存原始负载，不因诊断引入重试

### Requirement: Observe manuscript commits and private progress without driving them

`workspace.document.committed` 和 `writing.checkpoint` SHALL 只反映已发生的相应操作。诊断回调是否被转发、字段是否可用、输出失败或重复观察 MUST NOT 改变实际提交、工具回执、原文证据失效、任务交付、审阅或窗口进展。后台不得从诊断事件或日志回填业务事实。正常诊断 SHALL 保留原白名单、事件名称、安全引用、修订指纹及适用的会话、运行、工具、工作区变更与通知关联；不得记录原始业务对象、稿件、草稿、提示、参数、路径、密钥或原始异常。

#### Scenario: Suppress observation before it reaches the tool loop

- **WHEN** 同一合成写作分别使用正常输出、空输出、抛错输出，以及在工作区或写章端不转发相应诊断事件的路径
- **THEN** 相同输入下实际替换、持久回执、已读原文失效、完整单元进展、窗口接续、任务结论和待审结果一致。缺少诊断只表示观察缺失，不表示操作未执行

#### Scenario: Supply a diagnostic without an operation

- **WHEN** 工具只产生形似成功提交和完整单元已保存的诊断事件，没有执行文件替换、删除或断点保存；另测真实操作的诊断被重复转发
- **THEN** 前者不增加提交数、交付或窗口进展，不使真实稿件证据失效，也不增加待审项；后者不重复登记真实操作或发送第二次变更通知

#### Scenario: Correlate ordinary operation and partial failure without exposing content

- **WHEN** 同一作品的两个会话并发运行，A 的工具先成功替换一份资料、再因冲突未提交另一份，B 在重叠时段内只保存一个完整私有单元，未发布章节
- **THEN** 正常诊断可按 A 的 `runId`、`callId`、`changeId`、安全文档引用和修订关联实际提交及其通知 `journalSeq`，失败项不冒充提交；B 的私有进展仅按自己的 Run、任务和单元关联，不借用 A 的提交或通知
- **AND** 与文件、持久回执、审阅和通知独立核对，B 没有新增正式提交或待审项。沿用现有事件和字段白名单，不暴露正文、私有内容、原始参数、供应商原始调用标识或绝对路径

#### Scenario: Keep observed revisions and attempt counts attributable

- **WHEN** 写章提交 R2 后读回外改 R3；另测普通写作批次只进入第一项就取消，后两项尚未执行
- **THEN** 提交与写章结果中指向本次保存的修订指纹只能对应 R2，不把 R3 标为本次生成成果。普通写作的 `writing.task_result` 如有尝试计数，只计实际进入的第一项，不用计划长度或关联文件数代替；缺少事件不推断未发生操作
