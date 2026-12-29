## ADDED Requirements

### Requirement: Guide planning citations by what the excerpt directly supports

为大纲、主体或伏笔取用官方资料时，`generate-novel` SHALL 指导主 Agent 按实际收到的原文、来源、版本和适用条件核对拟写的具体事实。仅命中官网、找到同页、得到合规候选或记录了归因 MUST NOT 被指引当作整段已有官方依据。指引 SHALL 区分原文支持的事实、尚未核实的条件与本书扩写，允许复用足够的发现；核对建议不得成为写入审批或强制调查步骤，也不得自动触发额外模型请求。

#### Scenario: A heading supports a name but not the described effect

- **WHEN** 子任务交回的短摘只有能力名，计划中的主体卡还描述了效果和使用限制
- **THEN** 指引说明可只引用名称，将扩写与官方事实分开；若效果必须有官方依据，可定向查找支撑该版本效果的正文或标为未证，不让标题为扩写背书

#### Scenario: A complete excerpt can be reused without repeating the investigation

- **WHEN** 已派发短摘与目标版本、人物和条件一致，另一项只有索引或缺少决定性条件
- **THEN** 指引允许直接采用前者并把引用随对应段落保存，只对后者按需回读完整发现或复核；无需重复抓取充分的来源、等待所有任务或为归因另发写入

#### Scenario: Guide children to resolve the actual gap rather than rephrase evidence

- **WHEN** 主 Agent 委派多项规划取材，已有合规结论可复用，但同一片段还支持另一独立条件
- **THEN** 派工示例可提醒子任务核对相邻实读原文和已有结论，足够时按原 ID 确认，有新事实才另交，无法核实时说明具体缺口；不要求每页报告或限制交付条数
