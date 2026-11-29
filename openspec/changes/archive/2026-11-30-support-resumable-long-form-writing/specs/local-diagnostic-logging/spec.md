## ADDED Requirements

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

### Requirement: Scope registration decisions are traceable without content

每个进入执行并返回或抛出的 `book_task_scope` 调用 SHALL 记录一次范围登记终态。诊断 SHALL 在实际判定点记录阶段和白名单内的有限原因，区分工作区读取失败、当前 Run 或作者绑定失败、候选项无效、候选作品不符、当前 Run 无可续接目标、缺失目标或断点、插入顺序不符、现稿证据或资料路由拒绝及其他本地失败。对于去除首尾空白后非空的引用，检查 SHALL 区分引用过短、未匹配、多条匹配和匹配来源过长。当检查实际发生时，可记录引用是否提供及是否非空、实际使用的历史分支、可匹配行数和截到 2 的匹配数。登记结果 SHALL 区分核验前的预算拒绝、有效 `allowed: false`、无效或缺失判定、核验请求失败、超时、取消和有效登记。未进入工具执行的参数结构拒绝继续由 `tool.rejected` 记录。

范围登记终态 SHALL 关联 `runId`、`turn`、`callId` 和提出候选的请求 `spanId`。控制阶段恢复可按该 `spanId` 追溯恢复事件及 `originalSpanId`。调用核验模型时，SHALL 用独立的核验 span 关联同调用的核验模型记录。以匹配的 `model.budget_dispatched` 核对实际派发。即使工具结果被省略，终态仍可关联到本次调用。现有 `writing.task_scope` 保留其核验结果语义。诊断字段 SHALL 限于白名单内的类别、有界计数、布尔值和宿主生成的关联标识，MUST NOT 记录历史引用、作者消息、提示、候选 ID 或参数、错误原文、文稿或供应商载荷。已有日志缺少这一事件时 SHALL 将具体校验原因视为未知。

#### Scenario: Identify the local rejection after an output-limit continuation

- **WHEN** 同一 Run 的 `pre_scope` 续接返回通过工具结构校验的范围候选，分别触发作者绑定失败、作品不符、无可续接目标、引用过短、未匹配或多条匹配，且失败工具结果未送回主 Agent
- **THEN** 通过原请求、续接请求和同轮工具调用关联到实际拒绝原因。引用检查的记录只含有界元数据。本地拒绝没有核验派发或正式提交，原工具结果和续接次数保持一致。

#### Scenario: Distinguish verifier dispatch and verdict from actual scope registration

- **WHEN** 范围调用分别遇到核验前预算拒绝、派发前或派发后取消、核验请求失败或超时、有效拒绝、无效判定及成功登记
- **THEN** 同一工具调用只产生一个登记终态，独立的核验 span 可与派发证据关联。日志能区分取消、失败、明确拒绝与有效登记，且无需保留任何请求或响应正文。登记本身仍无正式稿件提交证据。

## MODIFIED Requirements

### Requirement: Narrowed output-limit continuation is traceable without content

后台 SHALL 用白名单中的有界枚举、计数、安全关联标识和已允许的修订指纹记录明确触限、恢复决策、实际派发及结果。诊断 SHALL 支持按同一 Run 和适用的窗口、逻辑轮、工具调用或写作单元，追溯原请求 `spanId` 与每次实际恢复请求的新 `spanId`，并区分主 Agent、写章及其他生成子请求。选用的恢复方式、原请求及接续请求的实发输出上限、未派发或实际派发、重复触限、无有效进展、检查点失效和取消 SHALL 可核对。坏 JSON、范围或上下文不允许拆小以及本地篇幅保护 SHALL 可区分。恢复评估不代表派发，已派发也不代表写入。只有实际工具回执及文档提交能证明写入。不得记录半截参数、原始提示、思考、文稿、密钥或供应商原始响应。

主 Agent 恢复 SHALL 以有界类别区分等待范围登记、等待整书指引送达和已授权工作拆分。诊断 SHALL 能关联控制阶段评估、实际续接派发、范围登记结果和首次完整指引派发。检索、候选及加载结果都不计为已登记、已送达或已提交。无进展、拒绝、混合失败使用了同轮额外尝试以及取消等结果 SHALL 可核对。

控制续接 SHALL 记录实际预算用途、输入估算和实发输出上限，以及适用的有效推理设置。流终态 SHALL 能通过同一 span 核对有无响应头、首个流事件、有无及何时首次或最后一次推进有效载荷、对应时限类别和有界计数。首事件、心跳和流中内容推进有各自的证据。有效载荷推进不计为工具执行或写作提交。只记录阶段、耗时、允许的设置类别和聚合计数，内容和凭据 MUST NOT 进入日志。

使用有界流时限的整书正文请求 SHALL 提供同样的流阶段证据。因本地流超时缩小待写段时，SHALL 用 `chapter.timeout_recovery` 按写章调用关联原请求、实际续接派发及其时限类别。完整片段保存和正式稿件提交各自沿用对应证据。

诊断 SHALL 区分官方供应商明确的余额耗尽、普通限流、鉴权及传输故障。余额耗尽只记录固定分类及协议状态，相关原始响应、账户信息和凭据 MUST NOT 进入日志。

#### Scenario: Correlate a truncated attempt with only the valid continuation work

- **WHEN** 主 Agent 显式触限后派发受限动作，同一 Run 的后续写章请求再次明确触限并缩小未完成段落；对照用例在恢复评估结束后没有派发
- **THEN** 日志能区分请求类别及明确触限等终态，通过各自的原 `spanId` 和新 `spanId` 核对实际派发与出站额度。截断批次没有工具执行，未派发的评估没有新模型请求或派发预算证据，日志无载荷内容

#### Scenario: Distinguish a scoped follow-up dispatch from rejection before tool execution

- **WHEN** 正式写作范围已有剩余任务，原模型响应因 `output_limit` 在工具执行前被拒，随后实际派发一个受限的同轮续接；对照用例没有可执行候选
- **THEN** 可用预算、恢复、工具执行、文档提交和任务结果事件核对轮次、请求和真实出站额度，原批次未执行，续接有无提交或其他有效进展可分辨；不留存截断参数，未派发判定也不计为请求

#### Scenario: Trace a length stop before scope or guide delivery

- **WHEN** 主 Agent 因明确触限进入控制阶段恢复，先取得本轮有效登记或实际派发完整整书指引，再按既有流程提交一章。对照例中控制恢复未派发或未推进
- **THEN** 可按原新请求 span 与逻辑轮区分评估、实际请求与实发额度、范围核对、指引加载和首次完整派发。正式提交仍以匹配调用和修订的回执及提交事件证明，诊断不含原始参数或内容

#### Scenario: Trace a recovery timeout after the first stream event

- **WHEN** 首轮 Chat 明确触限，控制续接收到 HTTP 200 和首个流事件，但在工具执行前停滞或达到总时限
- **THEN** 原请求与续接 span 可关联。诊断显示续接的实发控制预算、有效载荷有无推进以及真实的时限类别。没有执行范围工具时，不产生登记核验或正式提交证据。

## REMOVED Requirements

### Requirement: Distinguish explicit Chat length stops without extending recovery

**Reason**: 明确触限的识别扩展至三个已支持协议，满足当前写作恢复条件的明确 Chat 触限也可进入相应恢复路径。

**Migration**: 使用跨协议终态分类及实际续接记录核对该请求；旧日志仍按原记录解读。
