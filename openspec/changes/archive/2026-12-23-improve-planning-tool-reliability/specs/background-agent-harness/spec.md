## ADDED Requirements

### Requirement: Keep optional finding attribution best-effort at the write-tool boundary

`book_apply_changes` 的 `operations[].taskFindings` SHALL 作为可选归因信息处理。其缺失、结构不完整、无法匹配发现或不满足归因观察条件 MUST NOT 阻止同一调用中的其他有效操作保存。正文、操作、作品绑定、revision 和真实写入冲突继续按既有规则验证。工具只在真实提交后记录满足条件的归因项，且 MUST NOT 为校正无效归因启动额外模型请求。

#### Scenario: Invalid attribution does not discard valid writes

- **WHEN** 一次 `book_apply_changes` 调用包含有效的大纲更新和其他有效材料操作，其中归因缺少 quote、quote 为空、超出归因短句长度或包含较多无效标记
- **THEN** 所有仍符合原写入规则的操作正常提交，无效归因不产生记录，工具不为修正归因新增模型请求

#### Scenario: Valid attribution remains optional beside strict write conflicts

- **WHEN** 一次调用同时包含可用归因和有效材料操作，但某文档的 revision 已冲突
- **THEN** revision 冲突仍按原写入结果报告，可独立成功的其他操作继续提交，归因不会覆盖冲突或改变正式写入规则

### Requirement: Keep planning answer qualification bound to the submitted finding

显式 `planningResearch` 的 `task_report` SHALL 只根据本次答案表达或本任务、本必查点的已接受 `findingId` 结清该点。当前答案明确标记为错版、背景、二手或未知时 MUST NOT 继承同段旧发现的合规资格。按 ID 确认 SHALL 保留所引用发现的原有来源、适用性与资格。每项 `recorded` 回执 SHALL 将来源性质、适用性和资格与其 findingId 一一对应。

#### Scenario: A disqualifying answer does not reuse an earlier qualified item

- **WHEN** 某必查点已有一个合规直接发现，随后子 Agent 使用相同定位提交新的 `answers`，并将其适用性明确标为错版、背景、二手或未知
- **THEN** 该次提交不会借用旧发现结清必查点，旧发现本身仍保持原状态，其他已确认必查点不回退

#### Scenario: Explicit confirmation preserves the referenced finding qualification

- **WHEN** 子 Agent 通过同一任务和同一必查点的 findingId 确认一个已接受的合规发现
- **THEN** 该点可依原资格结清，不重新生成发现，也不改变该条目的来源性质、适用性和资格

#### Scenario: Mixed findings retain their own classifications in the receipt

- **WHEN** 同一完整报告对同一或多个必查点交回不同来源性质和适用性的多个发现
- **THEN** 每个 recorded findingId 返回自己的点、来源性质、适用性和资格，不以最后一条发现的分类替代其他条目

### Requirement: Preserve distinct planning facts while deduplicating the same located claim

规划发现 SHALL 分别表示原文证据和可独立使用的 claim。相同必查点、来源快照和规范化 claim 通过另一种受支持定位方式重复交回时 SHALL 复用同一发现标识。相同片段支持的不同 claim SHALL 保持为可分别读取的发现。来源片段和来源快照的重读 MUST NOT 被重复 claim 计为新的外部来源读取。

#### Scenario: Retain different claims from the same source passage

- **WHEN** 同一必查点和来源快照的一个片段分别支持两个不同的具体 claim，并且子 Agent 分别提交它们
- **THEN** 两个 claim 都能按各自 findingId 读取，任一 claim 不覆盖或消除另一个

#### Scenario: Reuse a finding when the same claim uses another locator form

- **WHEN** 同一必查点和来源快照中的同一规范化 claim 先以段落编号提交，之后以支持的 URL 加原文摘录形式再次提交
- **THEN** 工具识别同一发现并复用其 findingId，不因定位格式变化生成第二条相同发现

### Requirement: Retrieve an accepted planning finding through the task read tool

`read_task_report` SHALL 能取回完整的已接受规划发现，包括其 claim、来源 URL、citation、适用性、来源性质和原文摘录。工具 SHALL 接受足以请求大于 4,096 估算单位条目的 limit，并受现有父请求上下文预算约束。仅返回索引时 SHALL 给出可再次读取的 findingId 或推进游标；索引、预算裁剪和未送达内容 MUST NOT 被当作完整发现已送达。

#### Scenario: Retrieve a finding larger than the former tool limit

- **WHEN** 一个估算为 4,132 的已接受发现首次因小 limit 返回 nextFinding 且没有完整条目，父 Agent 使用更大的受支持 limit 通过 read_task_report 重读该 findingId
- **THEN** 在现有上下文预算可容纳该条目时返回完整发现和原文，不重启或重跑子任务，完整条目实际送达前该发现保持未确认

#### Scenario: Continue reading when a result cannot fit the current request

- **WHEN** 完整发现超过当前请求能够容纳的上下文
- **THEN** 工具保留可读取内容并返回可继续使用的 findingId 或递进游标，部分结果不被标记为完整发现已送达

### Requirement: Match saved finding attribution within the same Markdown block

写入工具提交后进行的可选发现归因观察 SHALL 将成稿短句和对应来源 URL 限定在同一个 Markdown 内容块内。Markdown 段落、列表项、表格行、标题、引用块和代码围栏 SHALL 按语法块边界处理。普通段内软换行继续属于同一段。归因观察 MUST NOT 影响写入能否提交。

#### Scenario: Do not match text and citation across adjacent Markdown blocks

- **WHEN** 成稿短句和带有目标 URL 的 Markdown 链接分别位于相邻列表项、相邻表格行或标题与正文
- **THEN** 这些内容不构成同一项发现归因，文档提交结果不受影响

#### Scenario: Preserve same-paragraph attribution and ignore code text

- **WHEN** 成稿短句与目标 URL 位于同一段落且中间只有普通换行，或看似链接的文本只存在于代码围栏
- **THEN** 前一种可满足段落范围检查，后一种不会被识别为 Markdown citation，两者均不改变真实保存结果
