## ADDED Requirements

### Requirement: Choose independent planning work before waiting for a different deliverable

父任务的规划写入与等待指引及 `generate-novel` 示例 SHALL 以每份交付物实际需要的事实、作者要求、引用和写入前提区分可直接交付、仅缺可选扩展、仍缺必要条件三种情况。存在可推进的完整独立工作时 SHALL 建议先处理该工作；只有依赖指定任务未到结果时才建议定向等待。指引 MUST NOT 强制分批、轮询、改变工具顺序或增加专用模型回合，也不能通过占位、删除必要关系或降低作者要求实现提前交付。

#### Scenario: Save the ready card without waiting for an optional extension

- **WHEN** 器具卡只要求保管人、用途和地点，已有该版完整依据及出处；只有另一份伏笔要求的复位条件仍在调查
- **THEN** 示例优先完成并保存器具卡，不默认把复位条件扩成该卡的前置要求；伏笔仍保留完整复位条件及其出处要求

#### Scenario: Distinguish an author requirement from optional background

- **WHEN** 作者明确要求器具卡本身也写完整复位限制，或所需的结构化关联目标尚未成功提交
- **THEN** 不把欠缺条件的卡片当作已完整交付。可以先做其他独立工作，再定向核实、等指定结果、先交依赖项或如实说明缺口，不用伪造 ID 或不完整内容换取提交

#### Scenario: Issue an independent save before a targeted wait without using future results

- **WHEN** 父请求已具备独立材料的全部依据，写入工具和等待工具均已可用，另一份材料仍缺指定任务的结果，且是否等待不取决于本次保存结果
- **THEN** 指引可示范同一次模型返回先调用 `book_apply_changes` 保存独立材料，再调用 `wait_tasks` 等待指定任务。要使用后续工具结果的操作须等实际收到结果的父请求才能据此决定
- **AND** 分项失败、取消或等待超时不改变已提交项的真实结果；超时不等于子任务失败，不自动重放成功项

#### Scenario: Keep valid batching and legitimate waits

- **WHEN** 所需事实与写入前提均已齐备，或剩余所有必需材料都依赖尚未交回的同一调查结果
- **THEN** 前者仍可一次合批并按分项结果核对，后者可直接定向等待，不要求空转、提前生成依赖稿件或为展示并行而额外调用工具

### Requirement: Cite additional official assertions at their point of use across planning materials

`book_apply_changes` 的模型可见说明及 `generate-novel` SHALL 引导主 Agent 在主体、伏笔或大纲实际采用官方事实的 Markdown 段落、列表项或表格行内随稿放置对应出处，包括在其他材料或原创段落中新增的官方断言。每个来源只支撑其直接证明的内容；已有充分依据可跨材料复用。指引 MUST NOT 将整篇链接表、另一份卡片的引用、`taskFindings` 或先前提交当作本段证明，不要求为纯原创推演虚构来源，也不改变正式写入和可选归因的条件。

#### Scenario: Reuse a source without inheriting another card's citation

- **WHEN** 站点卡已经引用官方站点档案，伏笔为表现误会又写明该站点的实际位置
- **THEN** 即使该段标为本书原创，也应在使用该官方位置的内容块内附上对应出处；已有充分的可用原文和引用时不需要重抓，不用另一卡的链接替代

#### Scenario: Localize multiple sources within the authored block

- **WHEN** 同一条伏笔写到原档证明的次数、校订证明的复位限定和站点档案证明的灯号，或这些内容分散在列表和表格中
- **THEN** 指引要求事实与对应引用同段、同项或同行，使用多个来源时分别匹配；相邻另一行、独立链接表或仅引用校订不足以证明全部条件。一个连续短摘已充分支持多项时不要求机械拆分

#### Scenario: Separate fictional consequences from an unverified extension

- **WHEN** 作者要求基于官方设定编写原创情节，主 Agent 还考虑加入未经证实的器具新用途
- **THEN** 纯虚构的误会与后果可明确作为创作，不作为官方断言；无依据的可选设定可以不加，不为丰富背景默认扩查。若该用途本身是作者要求的官方事实，则保留核实或明确未证的责任

#### Scenario: Keep first-write and citation responsibilities compatible

- **WHEN** 主 Agent 未加载 Skill，直接创建带引用的主体与未排期伏笔，或混合调用仅部分成功
- **THEN** 首次工具说明仍能区分 `fields.name/kind` 与 `fields.title`，让正文及出处同次提交。以分项回执和真实修订判断结果，只处理未完成目标；不为引用检查新增审核、审批、归因写入或隐式模型请求
