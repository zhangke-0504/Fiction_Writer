## ADDED Requirements

### Requirement: Scope delegated planning questions by the facts needed in the draft

对大纲、主体或伏笔确需多路官方取材的场景，`generate-novel` 与规划派工字段说明 SHALL 引导主 Agent 通过现有派工信息说明用途、目标版本、各点所需事实及可省略的背景扩展。指引 SHALL 允许不同点分别答复、先交或明确未证，不把搜集更多例子当作完成条件。指引 MUST NOT 缩减作者要求、强制分工或等待、增加必填参数或改变独立材料的写入条件。

#### Scenario: Describe the intended use and exclude only optional expansion

- **WHEN** 某主体卡只需指定版本的使用次数和重置条件，另有一项独立的官方取材问题
- **THEN** 派工示例能以现有 `use`、`sourceScope`、`required[].need` 和 `deliverable` 表明两项必要条件和独立交付方式，无需遍历历代持有者或把同题不同网址拆成任务；若作者也要求核实持有者，该要求仍保留

#### Scenario: Keep supported facts usable while another point is unresolved

- **WHEN** 主 Agent 已收到足以支撑某项成稿事实的同版短摘，另一点尚缺必要条件或只有错版线索
- **THEN** 指引允许核对并复用前者，只对确实影响成稿的缺口定向补查或说明未证，不要求子任务先统一交终稿、主 Agent 重抓充分来源或等齐所有点才保存独立材料

### Requirement: Use planning navigation and saved evidence to resolve only necessary gaps

`generate-novel` 的派工示例及规划子任务说明 SHALL 以拟写事实、目标版本及不可缺少的限定界定每一点的回答边界，区分资料入口、已读原文、可用事实、完整答案与本书扩写。指引 SHALL 允许按需在已读目标资料中定位、展开同点已有发现、查具体入口或如实留缺，不把遍历网站、重复取得相同文字、搜集更多例子或等待其他点当作交付要求。

主 Agent SHALL 按实际收到的短摘、出处及适用条件核对成稿，只对影响采用的缺口定向回读或复核。子任务私有视图 MUST NOT 被当成主 Agent 已读；主 Agent 仍用 `read_task_report` 获取已交发现。指引不得引入额外审查、强制检索、写入审批或新的模型回合。

#### Scenario: Stop broadening an unproductive directory search

- **WHEN** 一个必要条件只找到长目录、重复正文或第三方指向目标站的入口，任务内可见资料仍不足
- **THEN** 示例区分定位入口与核实正文，有具体入口时可定向核对，确实无可行路径时可按点说明未证；不以目录、链接或查找失败证明设定，不要求连续翻目录或固定次数后停机

#### Scenario: Resolve the actual remaining condition, not the number of findings

- **WHEN** 四个待查点已有九条合规候选，一点的限制已由旧证补齐，一点仍需查同版限定，一点无法再核实，另一点有作者明确要求的独立事实
- **THEN** 指引允许按原 ID 确认充分的点、只补必要限定、在 `unverified.reason` 中明确复用仍适用的具体缺口，并保留独立事实。尚有可查点继续用 `progress`，整项结束才主动用 `partial`，不用数量推定已答或自动沿用旧缺口

#### Scenario: Cite only what the visible passage supports

- **WHEN** 一个发现带有目标站出处但短摘只有编号或孤立标题，拟写内容还描述了作用和例外
- **THEN** 指引允许仅引用编号或名称、另找同版直接依据、将扩写明确分开或说明未证；不把合规标签或相邻上下文当成整段官方依据，不为纠正引用要求暂停独立材料的保存

### Requirement: Delegate a research boundary without narrowing the author's question

`generate-novel` 和规划派工说明 SHALL 分开说明拟写用途、各点必需事实、可作证的来源与版本，以及可以继续调查的范围。示例 SHALL 按作者限制选择可选的 `planningResearch.boundary`，说明开放调查、仅限所列资料、沿资料明确指向的相关入口调查的区别。MUST NOT 将官方主机、起始网址或一次未命中当作封闭范围，不能为减少工作删去作者要求、强制分工或新增必填步骤。

#### Scenario: Apply the same source standard to different research boundaries

- **WHEN** 两份派单都需要同版官方依据，一份仅限列明的两份公告，另一份给出两处起点但允许查其他官方资料
- **THEN** 示例分别使用 `listed` 和 `open` 或省略边界，均保留作者所需事实。前者在指定资料中无从核实时说明未证，后者可沿新的具体第一方线索补查；二者对出处与版本的要求不变

#### Scenario: Follow a relevant supplement without re-reading every page as a directory

- **WHEN** `linked` 任务提供长目录，具体条目另指向必要增补，普通已读正文没有其他可见入口
- **THEN** 可从已知目录定位，复用已知地址并直接核对增补正文，不默认重抓无入口正文或遍历目录；导航情况不明时保留核对具体线索的选择，不把站点自身文字当成扩大范围的授权

### Requirement: Deliver supported facts early and cite each source for what it proves

`generate-novel` SHALL 示范按点先交付可采用事实，再为尚缺的条件定向补查。整点可由同点多条已接受的同版发现共同支撑，但每条结论 SHALL 只归于其直接依据。主 Agent SHALL 按实际收到的短摘、版本和出处采用事实，必要时按点读取其他已交发现。MUST NOT 用代表 ID、合规标签或归因记录代替缺失的限定，不要求额外审查、专门归因写入或等待所有点结束。

#### Scenario: Save usable work while a sibling point still needs investigation

- **WHEN** 子任务已交回两个可独立采用的事实，仍有另一点需要读取已知资料
- **THEN** 派工示例允许同轮先交再查；父 Agent 实际取得所需条目后即可保存对应独立材料。尚未取得的增补不能当作已读，不要求为了阶段报告额外唤醒父 Agent

#### Scenario: Cite two complementary passages without merging their provenance

- **WHEN** 主 Agent 拟写使用次数与重置条件，当前只收到证明重置条件的增补短摘，次数来自同点另一条原档发现
- **THEN** 可用 `read_task_report` 按点或 ID 回读缺少的已交原档。核实后在对应成稿处分别引用原档和增补，不以增补单独证明次数；若仍拿不到原档则缩小结论或标明未证，不把子任务私有回看当作父请求已读

#### Scenario: Use one continuous passage when it supports the full rule

- **WHEN** 同一份实发的同版连续短摘已直接支持次数、重置条件及成稿所需的全部限定
- **THEN** 允许用一条完整事实及其出处交付和采用，不按数字、标点或句长强制拆分，不为验证已充分的条目再查网页或再作一轮报告
