## MODIFIED Requirements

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

### Requirement: Resolve planning points from saved evidence without a second investigation

规划子任务 SHALL 能在既有调查反馈与本地回看中按必查点找回可确认的发现标识、缺口和状态，包括早期证据已离开活跃历史的点。反馈 SHALL 优先展示待处置点的代表候选和下一步，不能只保留全局最后几条。多点缺口不得相互覆盖。确认、先交和明确未证 SHALL 可在同一完整报告中分别处理。仅保存、重复、缺少缺口说明或命中某个数量 MUST NOT 自动视为答完；已答点不得因重复或不合要求的条目回退。全部处置且含未证时 SHALL 以 `partial` 结束，仍有待查点且请求继续时，在本次委派尚有轮次的范围内保持运行。轮次用尽不改变各点的证据与答复状态。

#### Scenario: Recover an earlier point and close it by reference

- **WHEN** 某点已有合规候选，另一点随后提交很多条目，历史已裁剪，子任务要确认前一点并同时回答最后的待查点
- **THEN** 仍能从有界状态或本地分页找到旧点的有效 ID，无需联网或复述全部证据；同次确认完成，不重复计证、不另发总结请求，也不执行同批后续查询

#### Scenario: Keep independent gaps and stop with a truthful partial result

- **WHEN** 子任务在同批确认一点、为另一点提交仍有缺口的证据、把第三点明确为无法核实，且混入跨点引用或重复线索
- **THEN** 只有明确且合规的点结清，待查点可继续补证，已答与未证信息不丢失；后续最后一点得到答复时因仍有未证而在本次部分结束，无需空转一轮

## ADDED Requirements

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
