## ADDED Requirements

### Requirement: Offer optional parallel research guidance for novel tasks

绑定小说的主 Agent 指引 SHALL 说明可考虑将相互独立的只读取材工作显式委派给子任务，例如不重叠章节范围的查证，或按人物、伏笔分组的证据盘点。指引 SHALL 同时说明适合直接处理的小型精确编辑，并说明子任务启动后主 Agent 可继续不依赖其结果的工作，只在报告会影响后续决定时等待。委派保持显式、按需和只读；提示、作者措辞或发现结果 MUST NOT 自动启动任务、要求先取得报告才能编辑或改变既有保存归属。

绑定小说的主 Agent SHALL 在首轮模型工具目录中直接获得 `start_task` 和 `wait_tasks`。小说主 Agent 指引 SHALL 要求其在整书或多章节核查、多个角色或伏笔盘点、以及比较多条独立线索时主动评估并行拆分；存在至少两个有界且互不依赖的只读调查，并行能推进当前目标时，应显式启动子任务。任务说明 SHALL 限定单个主题或互不重叠章节范围、最多三条关键证据，并提醒子任务尽早提交有界报告、预算不足时提交 partial。主 Agent MUST NOT 原样重启因 `task_budget` 失败的同一调查。作者要求调查报告、证据清单或比较结论时，主 Agent SHALL 在最终答复前用 `wait_tasks` 取回已启动任务的状态和报告。绑定小说子任务首轮 SHALL 直接获得 `book_search_text` 和 `task_report`，以带范围的精准搜索查证并尽早交付报告；子任务目录不提供可翻页枚举整本目录的 `book_get_context`。普通目录继续按需发现委派工具。

#### Scenario: Use delegation tools on the first novel request

- **WHEN** a bound-novel request needs independent research across multiple chapters, characters, or clues
- **THEN** the first model request can call `start_task` directly, and `wait_tasks` is available to retrieve reports without a discovery round trip

#### Scenario: Keep parallel research within task budgets

- **WHEN** a bound-novel audit can be split into multiple independent investigations
- **THEN** the main Agent gives each child one narrow topic or chapter range and a short evidence deliverable; each child reports completed findings early or returns a partial report with unresolved questions before exhausting its budget

#### Scenario: Reserve the final child request for its report

- **WHEN** a novel child reaches its model-request limit or approaches its read limit before reporting
- **THEN** the Harness reserves the final model request for `task_report`, exposes no further read tools for that request, and accepts a bounded completed or partial report without increasing the existing quotas

#### Scenario: Give novel children direct access to focused search tools

- **WHEN** a read-only task starts in a bound-novel Run
- **THEN** its first model request includes focused book search and task reporting tools, while the child remains unable to enumerate the full book, write, or delegate

#### Scenario: Retrieve delegated evidence before giving the requested audit

- **WHEN** the author asks for findings or an evidence list and the main Agent has started relevant child tasks
- **THEN** the main Agent uses `wait_tasks` to retrieve their status and reports before its final answer, while continuing only independent work that does not repeat the delegated scope

#### Scenario: Consider parallel research while progressing independent work

- **WHEN** 绑定小说的请求需要查证多个互不重叠章节范围，主 Agent 发现并启动两个只读子任务
- **THEN** 主 Agent 可继续处理不依赖报告的独立工作，按需等待报告，再由主 Agent 根据当前作品证据决定正式写入

#### Scenario: Keep a precise local edit on the direct path

- **WHEN** 作者要求对已知单章中的唯一原文锚点做小型精确修订
- **THEN** 提示允许主 Agent 直接读取并使用现有补丁能力，不要求创建子任务或等待调查报告

#### Scenario: Keep guidance advisory and preserve explicit delegation

- **WHEN** 作者提出长篇、批量盘点或多个主题的请求，但主 Agent 未显式启动子任务
- **THEN** 后台不因请求内容、提示示例或工具搜索结果自动创建任务，普通主工具和正式写入仍沿既有流程执行
