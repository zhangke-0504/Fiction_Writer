## ADDED Requirements

### Requirement: Compare chapter response-header deadlines independently

响应头试点 SHALL 使用独立实验入口与隔离实例，仅改变正文流响应头时限 A 30 秒、B 60 秒。两组首载荷、空闲及绝对总时限 SHALL 为 60、60、300 秒，不叠加首载荷试点的延长值，不影响普通会话或规划请求。默认与离线验证 MUST NOT 发起计费请求。

#### Scenario: Delayed headers and a distinct post-header stall

- **WHEN** 本地 GenAI 夹具在派发后 29、31、45、59、61 秒分别返回响应头，后续立即完整生成
- **THEN** 29 秒两组均成功，31、45、59 秒仅 B 成功，61 秒两组均为 `headers` 超时；到达各自截止时不允许迟到写入。若 B 在 45 秒获头后又等待超过 60 秒无有效增量，则原请求为 `first_payload`，不算头前失败

#### Scenario: Isolate and bound a live batch

- **WHEN** 显式启用响应头真实试点
- **THEN** 通过接口固定唯一 `gemini_for_test` GenAI 模型行、`xhigh`、五篇默认正文指南和 8,320 整章首发输出上限。四个合成题面三轮配对，AB、BA 各六对，逐单元独立书库和会话。跨轮最多 24 个首发、含恢复 96 次实发、2 小时；到限、失配或取消不扩批、不自动重跑、不写回原库或配置

### Requirement: Distinguish late response headers from verified original delivery

试点报告 SHALL 区分头前等待、头后首载荷、首预览和正式提交，独立记录头前超时、晚到后失败、恢复成功和原始首发交付。仅统计同一试次、Run、工具调用和首发请求的证据，不将另一臂或历史试次当作被截断原流的结果。

#### Scenario: A late response is not necessarily a completed chapter

- **WHEN** B 原始首发在 30 至 60 秒之间收到响应头，或在该臂截止时仍未收到头
- **THEN** 仅 HTTP 200、有效载荷、正常协议结束、一次写章成功且唯一提交和回执匹配最终非空修订、没有替代生成时，记为晚到原流交付。错误响应、断流、拆段和补发不得记入；无头超时仅列已观察下界，缺失证据及恰在边界的读数另列

#### Scenario: Report comparable outcomes without changing defaults

- **WHEN** 核对本次试点结果
- **THEN** 脱敏报告标明试验阶段、实测响应头分布和样本量、分组超时及提交率、同题结果和可比的延迟差、实际派发和可见用量。无慢请求或证据不足时不宣称等效，不凭试点自动更改默认值

## MODIFIED Requirements

### Requirement: Streamed chapter failures are distinguishable and non-committable

写章工具 SHALL 在收到协议认可的完整正文、并通过取消与受管版本检查后才正式提交。供应商明确触限、不完整流、本地篇幅保护、本地超时、修订冲突和取消保持独立分类。截断预览不得写为正式正文、已完成片段或进度。响应头后的暂态不完整流按现有单元规则，仅在未提交、未取消且必要前提仍有效时重取一次，与头前连接补发共用既有额外派发总额。

未显式指定其他策略的整章及片段正文流（`chapterDraftStream`）SHALL 从每次派发起等待 HTTP 响应头最多 60 秒，获头后另计 60 秒等待首个有效载荷，此后空闲时限为 60 秒。自原请求首次派发起的绝对总时限为 300 秒，任何阶段切换或连接补发均不得延后该截止时间。普通请求、分段规划和控制请求沿用各自的时限。

`draft`、`append` 和明确重写 SHALL 能通过单次请求交付普通章节，并可按实际篇幅分段组合。触限有可拆分正文时，缩小未完成单元、保留原任务和已有完整片段。对于使用适用长流时限的请求，保留启动、空闲和总时限区分；收到响应头后的明确本地流时限可按现有单元拆分策略续接，并保留原超时分类。目标版本冲突、取消或最小单元仍失败时停止重复派发并返回原因与可恢复片段。以上技术恢复不依赖整书登记或指引状态，也不产生语义审校重试。

每次请求 SHALL 使用当前单元和实际必需衔接，允许复用已完整片段的相关尾部，跨章事实仍以已提交正文为准。正常完成片段可作私有断点；完成章节按现有路径正式交付。`draft` 不覆盖非空正文，`append` 保留旧稿，`replace` 针对明确重写目标，`insert` 保留当前修订和唯一锚点及只插入的语义。

拆分后实际派发的每个片段请求 SHALL 用当前片段的起点、待写情节、篇幅和停点限定交付，替换整章生成指令，写入动作保持不变。续接已有完整片段时 SHALL 以实际已写的叙事状态为起点，提供足够的接缝引用，只要求补足剩余情节；旧规划与实际正文有差异时，不让模型为了兑现规划重演已写事件。分段规划缺失、嵌套拆分或复用有效断点时 SHALL 沿用同一交付边界，不增加内容判定、调度门槛或额外审校往返。

#### Scenario: An incomplete chapter stream does not commit

- **WHEN** 前两章已存，第三章返回了部分文本但没有有效终态，允许的一次重取亦失败
- **THEN** 不提交第三章截断候选，前两章和先前完整私有片段保留，明确指出流失败与待写目标

#### Scenario: A long chapter makes progress after explicit output or time limits

- **WHEN** 当前单元明确触限或符合条件的流时限到达，仍可拆分并已有可用完整片段
- **THEN** 只缩小未完成单元，在原 Run 续写；按实际生成单元选择预算，分类保留，全部齐备时只正式提交一次

#### Scenario: Late output does not overwrite the author's draft

- **WHEN** 作者取消，或在正在流式生成时保存了当前目标章的新修订
- **THEN** 不提交迟到结果，不将未完成流计作私有片段或正文；保留其它已存稿件和可用断点

#### Scenario: Continue from the actual first fragment after a chapter timeout

- **WHEN** 整章正文流曾输出临时文本后空闲超时，片段规划可用，且重新生成的完整前段实际写到了原计划后一处情节
- **THEN** 超时流的临时文本不进入断点或续接；实际派发的后段请求按已写到的位置继续，只要求尚未创作的本章情节，不同时发出写整章或重起章节的指令。完整片段按顺序正式提交一次

#### Scenario: Keep a continuation-only request when fragment planning is unavailable

- **WHEN** 已到响应头的章稿请求在首批有效内容前超时，分段规划未返回有效安排，前段随后完成
- **THEN** 后段请求使用已完成前段的实际接缝和本章待达成方向，指令仍仅交付后段；分段计划缺失不要求人工确认、重做已写前段或额外审校

#### Scenario: Resume a pending fragment without replaying the opening

- **WHEN** 作者明确继续同一章，现有断点含仍有效的完整片段和未生成的后段
- **THEN** 复用有效片段，实际请求从私有已写内容末尾继续；进度仍属同章，最终仅提交一次完整章稿

#### Scenario: Separate the production header and first-payload deadlines

- **WHEN** 默认正文流在派发后 59.999 秒收到响应头，又过 59 秒收到首个有效载荷并正常完成
- **THEN** 请求可成功；若派发满 60 秒仍未获头则为 `headers` 超时，若及时获头后满 60 秒仍无有效载荷则为 `first_payload` 超时。两种超时均不提交迟到正文
