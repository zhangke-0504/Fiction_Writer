## MODIFIED Requirements

### Requirement: Explicitly delegate read-only tasks within one Run

绑定小说与普通目录会话 SHALL 共用通用任务委派。主 Agent SHALL 能通过现有工具发现查看委派与等待能力，按需显式调用启动工具，传入有界任务说明、预期产物及可选来源引用。启动工具 SHALL 返回本 Run 的任务 ID 而不等待子模型；主 Agent 可继续执行独立工作或再启动任务。主工具执行顺序不变。后台 MUST NOT 根据作者措辞、书名、Skill、读取结果或模型触限自动委派，不要求作者另行选择委派模式或再审批。

子任务 SHALL 继承当前 Run 的作品或目录绑定与模型配置，维护独立模型上下文、工具往返和工具目录，不继承父或兄弟任务的历史、原生状态或未显式传入的附件内容。子工具目录 SHALL 只提供适用当前会话的纯查询和任务本地报告能力，不提供业务写入、记忆持久化、命令执行、范围登记、整书激活、递归委派或创建会话；子任务 MUST NOT 改动作品、工作区文件、父会话或进度。允许以 Run-scoped 报告返回查证、审阅、比较结果或候选文字，不视为保存。绑定小说子任务 SHALL 使用主 Agent 已有的符合条件的同轮恢复，同时保持独立的任务历史、工具和已接受结果；此行为不增加子任务专用的应用层 Provider 流重试或整项任务重启。

#### Scenario: Start independent tasks and make parent progress before waiting

- **WHEN** 主 Agent 发现委派工具，显式启动两个独立任务，且夹具保持两条子模型请求在途
- **THEN** 两个启动回执不等子模型完成，实际子模型请求有重叠，父 Agent 仍可发出下一条模型请求并执行不依赖结果的工作；没有改变普通父工具的执行顺序

#### Scenario: Keep discovery, inputs and output in the task's own context

- **WHEN** 子任务在带有父会话历史的小说或普通目录 Run 中多轮搜索并定向读取，或尝试发现父写入或委派能力
- **THEN** 子请求只含明确交付的任务输入及自己的往返，结果不泄漏到兄弟任务或父流与会话记录；只呈现当前绑定的纯查询，不能调用父写入或委派工具，普通目录不出现小说工具；父只按需取得报告

#### Scenario: No implicit delegation or fallback on a truncated parent response

- **WHEN** 主 Agent 未显式调用启动工具，或未登记范围时其含委派候选的回复因输出触限而截断
- **THEN** 不创建子任务、不执行截断批次，不猜写入参数；符合资格的已登记父续接仍只按既有逐项规则处理，不重放已执行调用

### Requirement: Bound delegated task resources and finish them with the parent Run

Delegated child tasks SHALL use the parent Run's selected model configuration and the same Provider-enforced per-request context, output budget, connection handling, and request timeout as the parent Agent. The task manager MUST NOT add per-task or per-Run model-request, tool-read, elapsed-time, concurrent-task, accepted-task-count, or cumulative-report-size ceilings. Request and read counts MAY be retained for diagnostics but MUST NOT reject or stop a task. The shared Provider's per-request budgets remain in force.

Each child Agent SHALL use the same 200-round model loop window as the main Agent. Ordinary-directory children SHALL end at that window limit with the same iteration-limit outcome as an ordinary-directory main Agent. A bound-novel child MAY continue into another 200-round window only when it has made new book-research progress within the previous window; duplicate results without progress SHALL NOT extend the task. The task manager SHALL NOT add a child-specific task timer or cross-Run continuation. Bound-novel children SHALL retain the main Agent existing eligible same-round recovery. This change adds no child-only application-level Provider stream retry loop or whole-task retry.

The parent Run SHALL own each task's lifetime. When the parent Run is stopped, fails, or completes, the Harness SHALL stop new child work, cancel unfinished children, and join them before Run cleanup. Task IDs, status, and report artifacts MUST NOT become available to another Run or resume automatically after restart. Child failures, Provider failures, cancellation, and still-running wait results SHALL remain distinguishable; one task's failure MUST NOT erase another task's result.

#### Scenario: Continue beyond former per-task and per-Run quotas

- **WHEN** a child exceeds the former request or read allowance, or a Run starts more than four tasks sequentially
- **THEN** the task manager does not reject or stop the child because of those former task-level or Run-level quotas, while shared per-request Provider budgets still apply

#### Scenario: Use the shared model-round window

- **WHEN** an ordinary-directory child reaches the shared 200-round window limit without a completed deliverable
- **THEN** it ends with the ordinary Agent's iteration-limit outcome rather than a child-specific request or elapsed-time quota

#### Scenario: Continue bound-novel research only after new progress

- **WHEN** a bound-novel child reaches the shared window limit after a new successful book-research result
- **THEN** it may enter another shared window; duplicate results without new progress do not extend the task

#### Scenario: Allow successive and concurrent explicit tasks without manager ceilings

- **WHEN** the parent explicitly starts more than two overlapping tasks or more than four tasks in one Run
- **THEN** each start launches without a task-capacity or accepted-count rejection

#### Scenario: Join children before stopping or releasing the Run

- **WHEN** the parent Run is stopped, fails, or completes while child model requests or managed reads are in flight
- **THEN** the Harness cancels and joins every unfinished child before Run cleanup, and the next Run cannot query prior task IDs or report artifacts

### Requirement: Deliver bounded delegated reports on demand

The wait tool SHALL query only task IDs from the current Run and SHALL distinguish completed, partial, failed, timed-out, and cancelled tasks from tasks that are still running. A wait timeout MUST NOT cancel a task. An unknown task ID MUST NOT discard the state, compact summary, or terminal reason of other known tasks. Progress reports MUST be based on fully accepted content, never truncated tool arguments, partial text, or native streaming fragments.

Each task report SHALL include a compact status summary, available references, and unresolved questions. `task_report` SHALL accept optional detailed content that is appended across multiple progress calls. Detailed report content MUST NOT have a per-task or per-Run cumulative token/byte ceiling; each individual model response remains subject to the shared Provider output budget. A child SHOULD append a progress report after obtaining a verifiable finding and submit completed when the requested deliverable has sufficient evidence, or partial with unresolved items when evidence is insufficient. No fixed count of requests, reads, or findings is introduced by this reporting path.

`wait_tasks` SHALL return task state, compact summary, and a Run-scoped report reference without embedding all detailed report content. The parent Agent SHALL be able to request a report page by task ID and offset/limit using `read_task_report`. Pages SHALL return their actual range, current report length, and continuation offset. A page reduced to fit the parent request MUST preserve the actually delivered range; omitted or deferred text MUST remain retrievable. Reports remain readable until the parent Run closes and are then cleared without becoming book, workspace, or persistent-session writes.

The Harness MUST distinguish summary/reference delivery from detailed page delivery and MUST NOT mark the detailed report fully delivered until the union of page ranges actually sent to parent model requests covers the complete terminal report. Repeated reads MUST NOT start or rerun a task. Task report text MUST NOT be duplicated into later parent history automatically.

#### Scenario: Save useful findings before continuing investigation

- **WHEN** a child obtains a verifiable finding but still has follow-up searches
- **THEN** it can append a progress report with the finding and source, then submit completed when the deliverable has sufficient evidence or partial with unresolved items when evidence is insufficient

#### Scenario: Wait timeout does not end or restart a child

- **WHEN** one child is running, a wait call times out, and the child later submits a report
- **THEN** the timeout leaves the child running, a later wait returns its terminal summary and report reference, and repeated waits do not restart it

#### Scenario: Retrieve every page of a detailed report

- **WHEN** a child appends detailed content larger than the former cumulative report limit and the parent requests successive pages
- **THEN** every page returns its actual offset range and continuation information, the content remains available until Run cleanup, and full delivery is recorded only after all report ranges reach parent requests

#### Scenario: Retry a page omitted by parent-context projection

- **WHEN** a requested report page is shortened or omitted because the current parent request cannot fit it
- **THEN** only the text range actually transmitted is counted as delivered, and the remaining range can be requested later

#### Scenario: Keep report delivery within the parent model context

- **WHEN** a parent requests multiple report pages while retaining other current tool results
- **THEN** normal active-context planning fits or projects each page using the same read-result context budget as other paged reads, without discarding the stored report
