## Context

This change originally combined several independent changes: stronger main-Agent delegation initiative, removal of child-specific resource quotas, paged child reports, child Provider stream retries, and uncensored live-test orchestration. The author now narrows the intended result to child constraint removal only. The main Agent's decision to start child tasks must return to the behavior represented by `beaacf47daf7516e3ddfadc7598f3ba117aab291`; this is a selective behavioral restoration, not a checkout or reset to that commit.

The author accepts tasks 7.6 and 7.7 as passed because the matched runs exposed actionable implementation problems. This acceptance is about investigation value, not successful treatment completion or measured speedup. The baseline ended naturally with `task_budget`; the treatment was author-stopped and has no natural terminal result.

## Goals / Non-Goals

**Goals:**

- Remove task-manager-specific per-task and per-Run request, read, elapsed-time, concurrency, accepted-task-count, and cumulative report-size ceilings.
- Retain Run-scoped paged reports so detailed reports are not limited by one compact summary or a cumulative child-report cap.
- Keep each child on the shared Agent model configuration and 200-round loop window; retain bound-novel continuation only when new book-research progress is observed.
- Restore parent-Agent guidance, tool discovery, and first-turn visibility for delegation to the behavior at the reference commit.
- Preserve explicit parent task creation, child read-only boundaries, parent-owned writes, and parent-Run child cleanup.

**Non-Goals:**

- Do not add proactive triggers for batch subject/foreshadowing work, web research, whole-book preparation, long local edits, broad consistency checks, long-text searches, or prose candidates.
- Do not add direct child writes or change parent write ownership.
- Do not add a child-only application-level Provider stream retry loop or retry whole tasks; bound-novel children retain the main Agent existing eligible same-round recovery.
- Do not retain the E2E runner changes that independently alter observation cancellation policy.
- Do not claim the change makes parallel writing faster based on the interrupted treatment run.

## Decisions

### 1. Define retained scope as child resource-limit removal

The task manager must not reject or stop children because they exceed dedicated per-task or per-Run request/read counts, duration, concurrency, accepted-task count, or cumulative report-size quotas. Counts may remain diagnostic. The Provider's shared per-request context/output budgets, request handling, and parent-Run lifetime remain in force.

### 2. Keep paged report storage as part of report-size constraint removal

Detailed content remains Run-scoped and pageable. The parent must explicitly request pages, and complete delivery is counted only when all report ranges are actually dispatched. This keeps long child findings retrievable without injecting them into parent history automatically.

### 3. Restore parent-Agent activation behavior selectively

Restore the main-Agent prompt/guidance, discovery metadata, and first-turn tool exposure changed by this work to the behavior represented at `beaacf47daf7516e3ddfadc7598f3ba117aab291`. Do not switch the whole worktree to that commit; keep the child resource-limit changes and report paging. The named long-form scenarios are not new automatic or proactive delegation triggers in this change.

### 4. Remove independent retry and test-runner changes

The child-only application-level stream-retry loop and its retry-only diagnostics/tests are outside the narrowed scope and must be rolled back. Bound-novel children continue using the main Agent pre-existing same-round recovery. The E2E runner changes that remove its prior observation stops are also outside the retained product change. Preserve the already-collected 7.6/7.7 evidence without using it to claim a natural treatment terminal.

## Risks / Trade-offs

- [Risk] Removing task-level and Run-level ceilings permits very high request volume; the treatment reached 6,312 child dispatches and 21 full 200-round continuation windows before it was stopped. → Keep this observed risk explicit; do not reinterpret request count as useful completed work or speedup.
- [Risk] Paged reports can exist without reaching the parent; the treatment had progress reports but no full delivery or page reads. → Preserve delivery accounting and report diagnostics; report delivery remains distinct from task completion.
- [Risk] Children remain read-only, so lifting quotas alone does not create parallel chapter/subject writes. → Keep write execution outside this change and preserve the parent-owned write boundary.

## Migration Plan

1. Selectively restore parent-Agent invocation guidance, delegation discovery, and first-turn visibility to the reference behavior; do not reset the worktree.
2. Remove the child-only application-level stream retry code and retry-specific diagnostics/tests added by this change; preserve existing bound-novel same-round recovery.
3. Restore E2E runner behavior outside the retained child-constraint scope; keep the completed 7.6/7.7 evidence in the artifacts.
4. Retain only child resource-quota removal, shared loop behavior, Run-scoped report storage, and paged delivery needed to lift report-size restrictions.
5. Update regression coverage to assert the retained quota/report behavior and remove coverage that asserts reverted proactive invocation or retry behavior; run strict OpenSpec validation after artifact changes.

## Historical Implementation and Validation Results

本地实现已移除所有子任务管理器专属的请求、读取、时长、并发和 Run 总任务数上限；普通目录子任务与小说子任务都采用 200 轮主循环窗口，绑定小说子任务按新书内证据进展续窗。绑定小说父请求首轮先展示 `start_task`、`wait_tasks`、`read_task_report`。小说子请求也复用了主小说 Agent 的 Provider 整书流处理和适用的同轮恢复。报告按 Run 私有临时文件追加和分页，父 Run join 子任务后清理。

真实探针结果（2026-12-14）：

- 窄范围 DeepSeek smoke：`deepseek-flash` / `max`；一次两任务试次中，子任务分别使用 8 请求/11 读取和 18 请求/16 读取并均完成。父端读取 5 页，两份报告均有完整派发记录，约 122 秒，无作品写入。这证明报告暂存和分页交付至少在该试次中可用。
- 相同窄任务复跑：父 Agent 接受 4 个任务，子任务累计派发约 223 次模型请求。1 项完成，另 3 项在 180 秒观察上限处被自动化测试调用 `session.stop` 取消；完整报告数为 0，父端只派发过一页投影内容。此试次被测试截止截尾，不能据此断言这 3 项无法输出报告；它显示父 Agent 的启动、等待和读取行为跨试次不一致。
- 整书只读审查：4 个子任务被接受，累计派发 433 次子模型请求。两项确实先后失败：39 请求/40 读取时记录 `malformed_stream`（HTTP 200，流阶段失败）；48 请求/172 读取时记录 `output_limit`（Provider 以 `messages_max_tokens` 到达输出上限）。另两项在 10 分钟观察上限时仍运行；测试脚本随后调用 `session.stop`，日志记录父 Run `run.stop_requested`，这两项随父 Run 取消。完整报告为 0，但后两项属于测试截尾，不能算子任务自身失败。
- 《星锋纪元》第66–68章对照：基线子任务在 5 请求/10 读取后以 `output_limit` 失败；实验子任务在 180 秒测试观察上限时仍运行，已派发 8 请求/10 读取，随后由测试脚本调用 `session.stop` 取消。实验组没有足够观察时间判断它是否会完成或报告，故这不是有效的速度或报告稳定性对照。
- 《一之城》DeepSeek 100 章：基线 10 分钟得到 4 个非空章节、0 个子任务；实验组主 Agent 在约 72 秒以 `malformed_stream` 结束、0 个非空章节、0 个子任务。失败发生在父 Agent，不能归因于子任务；两组终态不同，不能作有效速度对照。
- Gemini `gemini-4-neon` / `xhigh` 在 5 分钟无章节进展后由测试脚本停止；GPT `gpt-6.2-sol` / `max` 在 10 分钟观察上限由测试脚本停止。两项都未提交目标章节。这些是带测试截止的未完成观察，不能证明模型最终无法完成；也没有证明子任务报告失败。

历史试次的测试脚本在达到配置的观察上限，或连续 5 分钟没有章节进展时，会主动调用 `session.stop`。日志中的 `run.stop_requested` / `task.finished: cancelled` 与此一致；这是实验设计设定的停止，不是子 Agent 自己返回失败。以上截尾试次由我设置的观察时限造成，不能用作子任务失败证据。当前已确认的实际运行故障是 Provider 流错误和单次输出上限；报告分页在一次窄任务试次中完整交付成功。父 Agent 是否能稳定选择委派并及时读完报告仍需更长、不中途截停的复测。现有结果没有建立端到端提速。

作者要求将整书输入改为 50 章并增加联网世界观查证后，旧 100 章提示的基线在 53 分钟、21 个非空章节、140 次提交后由作者主动停止；旧提示实验组也在作者暂停该案例时被停止，日志记录 122 次模型派发、2 次提交、未接受子任务。两次旧提示 Run 都属于用户截尾观察，不能与新 50 章提示配对，也不能用于最终速度判断。新提示将用于全新的隔离基线/实验组运行。

### 50 章整书终态对照（2026-12-14，v3）

相同《一之城》50 章作者原句与附件 SHA-256，均为官方 DeepSeek `deepseek-flash` / Messages / `max`，相同的顺序运行与续写规则；历史提交 `087c53a` 是基线，工作区变更版是实验组。两组均在单个 Run 内实际保存章节 1–50 后自然完成，没有外部停止，也无需发送“继续”。

| 观察                                    |           基线 |                       实验 |
| --------------------------------------- | -------------: | -------------------------: |
| Run 耗时（不含启动与最终取证轮询）      |    2:02:27.540 |                2:08:53.123 |
| 非空章节 / 总正文字符数（去除首尾空白） |   50 / 132,340 |                50 / 97,920 |
| 已保存主体 / 伏笔                       |        20 / 18 |                    13 / 16 |
| 主 Agent / 正文 / 回读请求派发          | 779 / 237 / 91 |             669 / 216 / 80 |
| 子任务 / 子模型请求派发 / 子读取        |     4 / 13 / 8 |             18 / 218 / 259 |
| 子任务终态                              |      4 partial | 15 partial、3 output_limit |
| 完整报告派发至父请求                    |  2（紧凑报告） |                          0 |
| 成功网页搜索 / 获取                     |          0 / 6 |                      9 / 8 |
| 作品提交事件（含目录、主体等）          |            140 |                        133 |

两组各有 50 个不同章节 ID 匹配章节提交回执，章节序号齐全且正文互不相同。实验组慢 6 分 25.583 秒（约 5.2%），总模型派发由 1,120 增至 1,183。实验组 15 项已提交部分报告，但没有完整派发，也没有实际调用分页读取；这不是报告存储或分页执行失败。实验组子任务终止错误为单次输出长度上限，没有符合新流重试条件的子模型错误，未触发新重试。两组有真实网页获取，但不能从取得网页或章节数断定原作设定全正确；两组正文体量及主体/伏笔覆盖并不相同。本次端到端观察不支持提速，亦不能从单次对照外推普遍效果或分离该 change 各项改动的因果贡献。

### 局部编辑复测暂停（2026-12-14）

《星锋纪元》第 66–68 章的基线在运行约 8 分 21 秒后按作者要求停止，父 Run 终态为 `cancelled`（`run.stop_requested: user`），无本轮作品提交；两个子任务在暂停前分别因旧 `task_budget` 和单次 `output_limit` 结束。队列已取消，实验组未启动。该试次不是自然终态对照，不用于提速或正确性交付判断；原书和隔离副本均保留。

## Scope Revision and Acceptance (2026-12-15)

Tasks 7.6 and 7.7 are accepted as complete at the author's direction: the run pair identified the request/commit imbalance, report-delivery failure, read-only child boundary, and repeated 200-round continuation behavior. The treatment was stopped before a natural terminal state, so this acceptance is not a speed or completion claim. The latest evidence and its limits are recorded below.

### 《星锋纪元》DeepSeek 子任务对照重测（中断观察，2026-12-14/15）

本轮使用 `ds_for_test` / `deepseek-flash`（Messages、`max`），两组采用同一提示（SHA-256：`d952c7ac4a0fb3ced1dd2d62d042da3392ed8a89bdc7109fd870d494d5e6bf09`）和冻结书库副本（SHA-256：`45e84e203623ada11f471594b96fb32818748070a82baf6035960d7a3286ffd4`，224 个文件）。基线运行旧 worktree（`087c53a716fcc576f294f33a0a8bbc8574ff5b5e`）；实验组运行当前工作区。

基线 Run `398895ea-773b-4a85-bc38-3951da6704d8` 自然进入 `failed`，耗时约 25 分 34 秒。4 个子任务全部以 `reason=task_budget` 终止且没有报告，累计恰好派发 16 次子模型请求（每任务分别为 6、6、2、2 次），没有章节提交。基线代码的任务默认限制为每项 6 次模型请求、每 Run 16 次、每项 12 次读取、每 Run 24 次读取、每项 180 秒、每 Run 300 秒；这是对照组运行旧版本时触发的限制。

实验组 Run `e509004d-324b-4cce-bb2e-ff0d326f8ded` 应作者要求在约 50 分钟后停止，Playwright/Electron 进程树被终止；它没有自然终态，也没有生成最终审阅文件。停止前完整日志累计 21 项子任务接受、6,312 次子模型请求、1,918 次主模型请求、13 条子任务终态，其中 7 条为 `partial/task_no_report/hasReport=true`，6 条为 `failed/task_no_report/hasReport=false`；另有 8 项未观察到 `task.finished` 终态。没有完整报告派发，也没有 `read_task_report` 分页调用。3 条 `workspace.document.committed` 都是主 Agent（`lane=agent`）的章节写入，子任务提交为 0。停止前最后一个五分钟检查点约为 50 分 12 秒：5,671 次子请求、20 项子任务接受、10 项子任务终止、3 次提交；第 66 章指纹变化，第 67、68 章指纹未变。日志另有 15,298 次 `book_search_text` 工具启动和 144 次 `task_report` 调用。观察到 3 次流阶段模型失败和 6 条流重试记录，但不足以解释数千次成功派发。

这里的“完整报告”指标严格指 `task.report_dispatch` 的 `delivery=full`：报告完整内容已交付主 Agent。它不表示子任务是否结束，也不表示是否曾保存 `progress` 报告。实验组有 7 个子任务保存过进度报告，但都没有提交最终 `completed/partial` 状态；主 Agent 没有完整读取任何报告。

这轮暴露了两项直接的设计原因：第一，当前子 Agent 仅获得 `book_search_text` 和 `task_report`，系统提示还明确禁止改动文件，因此没有直接写入章节的能力，所有 3 次提交都由主 Agent 完成。第二，放宽旧的全局请求配额后，小说子任务仍使用每窗口 200 轮的通用上限；每个成功且结果新的书内搜索都会记为进展，达到 200 轮后只要有这类进展就开启新窗口。停止前记录到 21 个以 `continue_tools` 结束的 200 轮窗口。没有最终报告时，父 Agent 又继续创建任务和推进自己的模型循环，造成请求快速累积而提交很少。

因此，这次是用户中止的部分观察，不能作为自然终态的完成率或速度对照；但它已证实：基线仍使用旧配额，实验组的子任务仍然只读，取消旧配额后又暴露出“200 轮窗口可不断续开、没有 Run 级请求总上限”的问题。书库原件未修改；所有运行数据保存在本地隔离目录 `data/state/parallel-novel-research-live-chapters-ds-test-v2-20261214-225525/`。
