## ADDED Requirements

### Requirement: Distinguish usable findings from report retrieval in parent planning tools

绑定小说且委派可用时，父侧规划工具说明 SHALL 让主 Agent 在不加载 Skill 的情况下区分本次请求中的可用原文、此前交接但当前需要找回的条目、尚未实发的索引和真正缺失的依据。`wait_tasks` 与 `read_task_report` 的说明 SHALL 区分已交规划发现和普通详细报告文本，说明按需找回原文的方式。指引 MUST NOT 将翻读报告、重新抓页、等待终态或归因标注作为已充分事实的采用前提，也不得改变交接、确认、预算、历史重放或工具可见性。

#### Scenario: Reuse an independently supported fact in a partial report

- **WHEN** 当前父请求通过通知或等待结果取得一条带完整短摘、引用、出处和版本的发现，可以直接支持拟写事实，但另一点未证或子任务仍运行
- **THEN** 工具指引允许核对后直接随稿采用该事实，无需为已证部分再读整份报告或抓取同页；未证部分保持独立，不因任务状态否定或扩大本条支撑范围

#### Scenario: Recover a previously handed off finding when a later request needs the original

- **WHEN** 原等待结果曾携带完整发现，后续请求只剩索引或状态，写作需要找回准确限定与引用
- **THEN** 指引优先用同一 Run 的 `taskId` 和 `findingId` 或 `point` 定向读取，需要列举时使用 `view=findings`；普通详情页不保证包含结构化发现，历史确认也不等于当轮仍有原文
- **AND** 不为此重启任务、自动重发旧报告或把显式回读算作新的交证

#### Scenario: Separate an undelivered index from a complete source

- **WHEN** 首次装配未派发、预算只容索引，或分页只返回 `nextFinding` 而没有所需条目
- **THEN** 不以摘要、链接、条目号或资格标签代替原文。指引保留按游标续读以及仅有 `nextFinding` 时按其 ID 单独增大条目预算回读的路径，实际送达前不确认完整条目

#### Scenario: Keep legitimate verification available after receiving a finding

- **WHEN** 已交原文只证明局部条件，版本或出处存在影响采用的疑问，或需要根据原页中的具体入口定位尚未取得的同版校订
- **THEN** 指引区分找回已交的互补条目与查找尚未交付的证据；允许对缺口定向复核或如实留缺，不能凭 `completed`、`qualified=true` 或曾读同址认定条件已齐，也不禁止合法读取

### Requirement: Delimit a planning assignment by responsibility rather than all permitted sources

绑定小说的 `start_task` 及 `planningResearch` 父侧字段说明 SHALL 区分作者允许的调查范围、各调查者的实际职责与成稿用途。面向需要批量搜索的多个独立官方问题仍优先并行，已知短资料、共享来源或紧耦合调查不因材料、地址或事实数量而默认拆分。指引 MUST NOT 改变工具发现、边界解析、授权、普通任务输入或只读子任务能力，不新增字段或根据请求内容自动启动、合并或拒绝任务。

#### Scenario: Read a short archive and its necessary correction as one investigation

- **WHEN** 两份材料共享已知的短原档，使用限制还需沿该页唯一明确的入口读取校订
- **THEN** 首轮可见的工具说明允许由同一调查者连续处理并复用结果，无需为每个页面、事实或成稿各启动一项任务

#### Scenario: Split genuinely independent investigations without duplicating the entire brief

- **WHEN** 父任务要批量检索两项独立的官方设定，选择自行调查器具及其校订，并委派站点查证
- **THEN** 指引建议在批量搜索前用 `start_task` 携带 `planningResearch` 派出站点问题，主 Agent 同时调查器具；子任务只需明确自己的必要事实、适用版本、用途与相关入口，不默认复查另一调查者负责的整个资料集

#### Scenario: Retain a shared entry or an explicit independent check

- **WHEN** 两个问题确实共享起点、作者明确要求独立复核，或无法确认某个入口是否影响本题
- **THEN** 允许保留必要重叠及后续核实路径。不得为降低重复率而擅自封闭范围、删去必查点或推定另一任务的私有原文已对本任务可见；清单无法列全时仍保留作者文字限制

#### Scenario: Preserve the existing task catalog and explicit invocation boundary

- **WHEN** 首轮未加载 Skill、委派未启用，或会话为普通目录、普通只读任务或子任务
- **THEN** 绑定小说且已启用时首轮仍直接提供 `start_task`，等待和报告工具继续按需发现；未启用时不新增入口。普通目录和子任务目录不变，不向非规划委派强加规划字段或新增调用
