## ADDED Requirements

### Requirement: Locate literal text and adjacent fragments in a dispatched planning snapshot

仅显式 `planningResearch` 子任务 SHALL 能在 `read_task_source` 中按本任务的 `sourceId` 和字面词定位，或以原片段号为锚，一次回看有界相邻片段。长段分片 SHALL 保留原文与分隔符，优先换行和自然句界，必须硬切时标示续接边界，投影和回看保持同一快照的原编号。字面匹配、邻段扩展和续接提示只可使用实际派发给该子任务的连续范围，MUST NOT 跨越缺号、从搜索预览补足、混用同 URL 的不同快照或回退到联网。

原有来源索引、按来源分页、单段调用和取消清理 SHALL 继续可用。局部回看 SHALL 遵循既有条目与上下文预算，区分命中、相邻上下文、实读范围内无匹配、来源不可用和结果未装入请求。回看 MUST NOT 新增外部来源、续窗进展、父通知或发现派发。

#### Scenario: Split a long line without losing its original text

- **WHEN** 原文包含换行、靠近上限的中英文句末、无标点长串和跨上限的代理对
- **THEN** 有合适边界时不在句中硬切，无合适边界时按不拆代理对的上限分片并标明硬切；每段最多 440 个 UTF-16 码元，依原序拼接与输入完全一致，重复投影不改变编号

#### Scenario: Find a label and its explanation without one call per fragment

- **WHEN** 同一快照的第 9、10、11 段均实发，10 是标题，11 是说明，子任务按第 10 段或命中该段的短字面词指定 `radius: 1`，预算充足
- **THEN** 一次本地调用按原号返回三个片段并区分定位项和邻段；未指定半径的旧段号调用仍只返回第 10 段，不增加网络访问

#### Scenario: Search across a hard cut but never across a projection gap

- **WHEN** 字面词跨连续已读片段，另一个相似词只能通过拼接第 1 和第 3 段、借用同 URL 的另一版本或兄弟任务片段才能得到
- **THEN** 前者能定位到涉及的原片段，重叠窗口不重复返回行；后者不命中，邻域在缺段处停止，不提示可取得未读正文，不将字面词当正则表达式

#### Scenario: Continue a projected local window without skipping rows

- **WHEN** 命中窗口只装得下首行或一行也放不下，之后按游标重读同一实读范围，另有确无命中和已释放来源的调用
- **THEN** 只发送完整行，`nextOffset` 只越过实际返回的行，零行保留原位置；无命中、不可用和预算未送达可区分，不把空页算作正文

### Requirement: Cite an exact excerpt spanning adjacent dispatched fragments

规划 `task_report` 的 `evidence` 和 `answers` SHALL 支持指定 `sourceId` 与连续逐字 `excerpt` 而不指定段号。短摘 SHALL 只从该快照连续实读原文中取得，并带回其最终 URL 和 citation。已有段号定位、旧 URL 加引文、逐条失配处理、发现身份和逐点资格规则 SHALL 保持有效。相邻回看、字面命中、改换定位方式或同一页面的其他内容 MUST NOT 自动成为结论的依据或提升来源资格。

#### Scenario: Hand off the relevant condition rather than the whole window

- **WHEN** 适用年份和关键事实被硬切分到相邻两段，子任务选择跨界、在原有短摘长度内的连续原文，并在另一种定位下再次提交同点同快照的相同规范化结论
- **THEN** 首次可保存并向父请求交付选中短摘及原出处，不自动附上整个窗口；重复提交复用同一 ID，不改写原发现、不重复计证或唤醒

#### Scenario: Keep a valid sibling when an explicit snapshot cannot support the quote

- **WHEN** 同一完整报告中，一项逐字摘录有效，其余摘录跨未读缺口或只能在另一快照找到，即使附带有效的同页 URL
- **THEN** 有效项独立保留，失配项提示未匹配，不从 URL 补找、不新增发现或据此结清；错版、二手、背景和未知仍不能借用合规资格

### Requirement: Compare saved planning claims with the remaining need on demand

规划子任务 SHALL 能用已有 `read_task_source` 的必查点视图按页或单点查看原需求、状态、计数、缺口及少量代表结论。每项结论 SHALL 与自己的 ID、版本、来源性质、适用性及资格一一对应，可确认的代表 ID 与仅作线索的项明确区分。展开内容 SHALL 受本地读取预算约束，不自动塞入每个调查提示或报告回执。查看、重复报告和按 ID 确认 MUST NOT 本身产生新发现、刷新来源进展或视作向父请求派发了原文。

#### Scenario: Recover a candidate after compaction and confirm it once

- **WHEN** 早期合规候选已离开活跃历史，后来同点或其他点又有多条线索，子任务定向查询该点并确认先前结论足够
- **THEN** 能在本点看到对应需求、缺口、候选结论和正确 ID，可用 `answers` 引用同任务同点的合规 ID 结清，不重抓、不复述、不另发总结请求；仅剩线索的点不获得可确认资格

#### Scenario: Keep independent facts and unresolved conditions separate

- **WHEN** 同一段支持两个不同事实，子任务保留其一、补交另一项，另一个点仍缺限定条件或只能明确未证
- **THEN** 不按同段或措辞相似合并独立事实，各自仍能按 ID 读取；缺口不串点，不因数量、回看或已存事实自动答完，仍可先交进展或如实部分结束
