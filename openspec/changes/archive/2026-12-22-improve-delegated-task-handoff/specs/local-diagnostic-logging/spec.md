## MODIFIED Requirements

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
