## ADDED Requirements

### Requirement: Resume planning from the remaining author deliverables

`book_apply_changes` 的模型可见说明与 `generate-novel` SHALL 引导父任务在部分交付后，对照作者目标、已知稿件和分项回执，区分已满足项、未保存项与尚未尝试的目标。指引 SHALL 用剩余材料的必要事实、就地出处和真实关联决定下一步，前提齐备时优先完成该材料。指引 MUST NOT 以批次成功、`pending` 为空或有提交修订代替作者要求的完整性判断，不新增确认步骤、隐式请求或写入门槛。

#### Scenario: An empty pending list does not finish an unattempted clue

- **WHEN** 作者要求两张主体卡和一条联合伏笔，首批只提交了两张符合要求的卡，`pending` 为空，父请求现在有两卡的成功回执及伏笔所需的完整依据
- **THEN** 即使未加载 Skill，写入说明也引导保留两卡的 ID 和修订，只提交尚未尝试的伏笔；若作者要求关联两卡，使用真实已提交的主体 ID，不要求重写两卡或重新核对与伏笔无关的事实

#### Scenario: A mixed batch leaves a real dependency unresolved

- **WHEN** 一张主体卡已成功保存，另一张未保存，剩余伏笔必须关联两张卡
- **THEN** 指引保留成功项，只处理仍需完成的卡和伏笔；允许用已知稳定 ID 同批先提交依赖项再关联，若决定依赖新回执则在收到结果后再做
- **AND** 无法兑现关联时报告真实缺口，不删除指定关系、虚构目标、重放成功项或将未执行候选当作已提交

#### Scenario: Resolve uncertain results without replaying the batch

- **WHEN** 分项结果为 `unchanged`、回执不完整、发现现稿有实质缺漏或目标修订已改变
- **THEN** 指引不把未变化算作新提交；确需核实时仅核对受影响的现稿，按真实修订、占用状态和作者授权处理，不把保留已交成果理解为禁止必要更正

#### Scenario: A rejected request has no item receipts

- **WHEN** 剩余材料的写入候选在工具执行前被拒，而早先的独立材料已提交
- **THEN** 指引保留早先成果，不把拒绝当作本批部分成功或某个字段必然有错；可按实际反馈修正未完成目标，不要求重新调查仍有充分依据的事实

#### Scenario: Optional attribution is not an outstanding deliverable

- **WHEN** 全部要求的材料、引用和关联已经完成，部分写入没有提供可选的 `taskFindings`
- **THEN** 指引允许按既有收尾方式核对并总结，不为补归因再次提交、回读或调查，也不把缺少可选标注误报为未保存

### Requirement: Organize official conditions and original consequences in a joint clue

`generate-novel` SHALL 用部分材料已保存后的联合伏笔示例，示范如何在既有可见线索和回收真相的分工下安放来自不同来源的官方条件、对应引用与本书原创后果。示例 SHALL 保留必要限定和揭示阶段，不默认重复铺陈已写卡片的可选背景。示例 MUST NOT 成为新格式要求、语义审查或强制改写已有材料的理由。

#### Scenario: Finish the clue without importing the entire subject cards

- **WHEN** 作者只要求伏笔写明器具每轮次数、复位的时机、执行人和方式，以灯号为线索，并创作误会及其后果
- **THEN** 示例在可见线索处给灯号配站点出处，在回收部分分别给次数和完整复位限制配原档与校订出处，按需单列揭示事实；原创误会和后果与官方断言分开，不为纯创作编造出处
- **AND** 不因站点卡已写位置而要求伏笔再写位置，也不把保管人、用途或站点背景变成该伏笔的必查条件

#### Scenario: Distinguish a repeated official assertion from a fictional reference

- **WHEN** 伏笔另一处再次断言官方条件，或在原创段落明确写出官方站点位置，而其他句子只回指名称或描写虚构后果
- **THEN** 示例要求每处实际断言在对应段落、列表项或表格行就地引证，不继承另一卡或相邻段落的链接；不把名称回指当成新增官方断言，也不为引用而默认重抓已有充分依据的来源
