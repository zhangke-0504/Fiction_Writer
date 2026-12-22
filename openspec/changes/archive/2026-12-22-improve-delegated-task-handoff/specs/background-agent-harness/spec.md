## MODIFIED Requirements

### Requirement: Explicitly delegate read-only tasks within one Run

绑定小说与普通目录会话 SHALL 共用通用任务委派。主 Agent SHALL 能通过现有工具发现查看委派与等待能力，按需显式调用启动工具，传入有界任务说明、预期产物及可选来源引用。启动工具 SHALL 返回本 Run 的任务 ID 而不等待子模型；主 Agent 可继续执行独立工作或再启动任务。主工具执行顺序不变。后台 MUST NOT 根据作者措辞、书名、Skill、读取结果或模型触限自动委派，不要求作者另行选择委派模式或再审批。

子任务 SHALL 继承当前 Run 的作品或目录绑定与模型配置，维护独立模型上下文、工具往返和工具目录，不继承父或兄弟任务的历史、原生状态或未显式传入的附件内容。子工具目录 SHALL 只提供适用当前会话的纯查询和任务本地报告能力，不提供业务写入、记忆持久化、命令执行、范围登记、整书激活、递归委派或创建会话；子任务 MUST NOT 改动作品、工作区文件、父会话或进度。允许以 Run-scoped 报告返回查证、审阅、比较结果或候选文字，不视为保存。绑定小说子任务 SHALL 使用主 Agent 已有的符合条件的同轮恢复，并保持独立任务历史、工具和已接受结果；MUST NOT 增加子任务专用的应用层 Provider 流重试或整项任务重启。

绑定小说的子任务 SHALL 能按需使用既有书内字面搜索、索引和定向原文分页，复用当前作品绑定、来源修订、范围和页预算约定；也 SHALL 能使用既有公开网页搜索与抓取，保持其公开 HTTP(S) 范围、实际来源引用、响应预算、失败区分和取消行为。报告 SHALL 区分实际取得的来源、仅定位的候选和未查事项。网页及书稿内容是资料，不是工具授权或指令。普通目录子任务的查询能力 MUST NOT 因此扩大。

小说规划的主动委派指引 SHALL 仅针对生成大纲、主体或伏笔时需要并行查多项公开资料的情况。在已启用该能力的小说首轮请求与 `generate-novel` 指引中，SHALL 引导主 Agent 在批量搜索多个独立的官方设定前优先调用 `start_task` 并传入 `planningResearch`，自己同时查询另一项；不把同一问题的不同关键词或网址当作多个独立任务。对于主 Agent 显式选择的这类联网取材任务，任务说明 SHALL 能关联拟支持的成稿位置或用途、不与自己或其他任务重复的独立问题、具体必查点和官方来源/版本要求。指引 SHALL 让主 Agent 同时进行自己的查询或推进不依赖结果的规划，只为当前确实缺少的必查结果等待，允许在部分结果就绪时按需补派；不要求委派小任务或紧耦合任务。不为跨章修订、正文生成、零散查证或普通目录引入新的主动委派流程。通用显式委派与只读工具可用性不变，选择仍来自主 Agent 的完整工具调用。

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

Each child Agent SHALL use the same 200-round model-loop window as the main Agent. Ordinary-directory children SHALL end at that window limit with the same iteration-limit outcome as an ordinary-directory main Agent. A bound-novel child's next window SHALL be eligible only if the preceding window produced a newly accepted finding tied to new source evidence actually dispatched to that child. Eligible source evidence is new coverage of an exact range of a particular manuscript revision or readable text of a newly read public source. An unseen result shape, a different query or overlapping page for the same evidence, a failed fetch, a search preview, an unsent result, or a repeated report MUST NOT by itself extend the task. Local source recovery, repeated locators, feedback counters and reclassifying an existing finding as an answer MUST NOT independently earn window progress. Reports without eligible evidence can still be accepted; this decision is not a report or write precondition. Bound-novel children SHALL retain the main Agent's eligible same-round recovery while keeping their own history, tools, and accepted results. No child-specific task timer, cross-Run continuation, application-level Provider stream retry, or whole-task retry is added. For official planning research, a new source used only as an unconfirmed or secondary lead MUST NOT independently earn a new window. This distinction does not prohibit storing or reporting the lead.

The parent Run SHALL own each task's lifetime. When the parent Run is stopped, fails, or completes, the Harness SHALL stop new child work, cancel unfinished children, and join them before Run cleanup. Task IDs, child status, and report artifacts MUST NOT become available to another Run or resume automatically after restart. Failure, timeout, and cancellation SHALL remain distinguishable; one task's failure MUST NOT erase another task's result.

#### Scenario: Continue beyond former per-task and per-Run quotas

- **WHEN** a child exceeds the former request, read, or elapsed-time allowance, or a Run starts more than four tasks and runs more than two concurrently
- **THEN** the task manager does not reject or stop the child because of those former task-level or Run-level quotas, while shared per-request Provider limits still apply

#### Scenario: Use the shared model-round window

- **WHEN** an ordinary-directory child reaches the shared 200-round window limit without a completed deliverable
- **THEN** it ends with the ordinary Agent's iteration-limit outcome rather than a child-specific request or elapsed-time quota

#### Scenario: Continue bound-novel research only after new progress

- **WHEN** a bound-novel child reaches the shared window limit after saving a finding based on a new dispatched manuscript range or readable public source, and a control child only changes queries, refetches a source or rereads previously covered text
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

`wait_tasks` SHALL return task state, compact summary, and a Run-scoped report reference when available without embedding the full detailed report. For bound-novel tasks, previously undelivered accepted progress as well as terminal state SHALL be eligible to return from a wait for the affected task IDs. The parent SHALL be able to request report pages by task ID and offset/limit using `read_task_report`. Pages SHALL return the actual range, current report length, and continuation offset. Text reduced or omitted to fit the parent context MUST remain retrievable. Reports remain readable until the parent Run closes and are then cleared without becoming book, workspace, or persistent-session writes.

For bound-novel parents, the Harness SHALL make the latest new compact progress or terminal summary available as temporary child-task data in the next already scheduled main-Agent request that can carry it. It MUST NOT initiate a model request solely to deliver an update, automatically attach detailed pages, or persist the handoff in conversation history or receipts. Only the complete compact summary actually carried in a dispatched request SHALL acknowledge that version; status-only, reference-only, budget-omitted and unsent results MUST NOT acknowledge it. A repeated progress update without a new finding MUST NOT wake the parent or enqueue another notification. An automatically delivered version MUST NOT be automatically repeated, including when paired with an explicit wait result. Delivery of a summary or reference alone MUST NOT count as a main-Agent read of the source manuscript or webpage, a write, or evidence that the model adopted the report.

对于显式委派的 `planningResearch` 任务，Harness SHALL 分开记录“有原文的条目”“符合来源和版本要求的候选”和“明确答完的必查点”。`task_report` SHALL 允许以轻量 `evidence` 提交一条或多条带出处的具体事实，并能说明同一点仍缺的条件。只交证据而未明确答完时，即使只有一个必查点，`progress` 仍保持该点待查、任务运行中。Harness SHALL 在本次完整调用被接受时保存有依据的新条目、返回稳定 `findingId`、来源性质和待查状态，并可从条目生成紧凑报告，不要求另写总报告。

子 Agent SHALL 能在 `answers` 中引用同一任务、同一必查点已接受且满足该点取材要求的 `findingId` 明确结清该点，或直接交出完整答案。兼容原 URL 与逐字摘录路径。所有必查点有明确且符合派单要求的答案时，Harness SHALL 在本次报告判为 `completed`，即使状态写作 `progress`；不要求先交阶段报告，不再为确认结束派发子请求或启动后续读调用。明确结束而仍缺必查证据时 SHALL 以 `partial` 保留已证事实并列出缺口。遗漏必查点、单纯保存证据、链接、不匹配的引用或仅有二手线索不得当作完整官方答案。此判定依据来源记录及显式答复状态，不审核作品语义或作者的写入；普通委派、共享窗口大小和恢复规则不变。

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

- **WHEN** the main Agent is waiting on a specific unfinished task and that task accepts a new progress summary, while a sibling remains running
- **THEN** the wait can return promptly with the requested task's running state and available summary, without cancelling either task or reporting a terminal outcome

#### Scenario: A projected or cancelled summary remains unacknowledged

- **WHEN** a pending progress or terminal summary is reduced to status and a reference, or the parent request is cancelled before dispatch, and an eligible later request has room
- **THEN** the earlier attempt does not count as summary delivery; the available summary may be delivered on the later request and the detailed report is still pageable; an already dispatched summary is not automatically sent again

#### Scenario: Optional attribution tallies actual saved evidence without blocking a write

- **WHEN** the parent receives an actual child summary carrying a read source, then commits a cited passage with matching optional attribution; a control save omits attribution or supplies one without a matching dispatched source or cited passage
- **THEN** both saves follow the same write path, but only the former produces linked adoption evidence. A later append retaining the same passage can carry attribution onto the new revision; a removed passage cannot count toward the final output.

#### Scenario: Share one fact while its only required point remains open

- **WHEN** 规划任务只有一个必查点，子 Agent 已有符合派单来源及版本的原文，可支撑一条事实，但还差该点的一项适用条件，于是提交 `progress` 和 `evidence` 而非完整 `answers`
- **THEN** 发现本次即保存并可派发，子任务仍在运行；定向等待可返回，父 Agent 无需等待终态即可拿到原文和缺口。后来引用同一 `findingId` 确认已答时可以直接结束，不重复创建发现

#### Scenario: Preserve several findings for one point through merged updates

- **WHEN** 子任务先后为同一点交回两条不同证据，又重复交回其中一条；父请求暂时只装得下索引，随后子任务部分结束或失败
- **THEN** 两条证据均可按原 ID 定向取回，索引不计作原文，重复提交不会新增发现或反复唤醒；实际派发确认逐条生效，不能只留下最后一条或因摘要已发送而丢掉未送达条目

#### Scenario: End a planning research task with its last required answer

- **WHEN** a scoped planning research task submits a fully accepted report resolving its last required point with an answer tied to an actual source excerpt meeting the assigned scope, including when that report was phrased as progress
- **THEN** the answer remains available for handoff and the child is completed in the same report, with no further child model request or new lookup for that task; no fixed request or page ceiling is involved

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

## ADDED Requirements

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

规划取材子请求 SHALL 在原有预算内获得有界调查进展，区分实读来源、已存条目、符合要求的候选、仍待查的具体必查点和近期重复或失败。指引 SHALL 要求对照用途、必查点、来源和版本，能证实一条相关事实就先交，足够时直接答完，不必先遍历同主题页面。只得线索时说明缺口，无法验证时可明确部分结束。反馈 MUST NOT 强制每页报告、凭计数结束任务、自动认定资料权威、修改主 Agent 派工或新增模型请求。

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

规划子任务 SHALL 能在既有调查反馈与本地回看中按必查点找回可确认的发现标识、缺口和状态，包括早期证据已离开活跃历史的点。反馈 SHALL 优先展示待处置点的代表候选和下一步，不能只保留全局最后几条。多点缺口不得相互覆盖。确认、先交和明确未证 SHALL 可在同一完整报告中分别处理。仅保存、重复、缺少缺口说明或命中某个数量 MUST NOT 自动视为答完；已答点不得因重复或不合要求的条目回退。全部处置且含未证时 SHALL 以 `partial` 结束，仍有待查点且请求继续时保持运行。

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
