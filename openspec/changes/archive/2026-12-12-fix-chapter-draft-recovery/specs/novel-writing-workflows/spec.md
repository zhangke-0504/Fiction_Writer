## ADDED Requirements

### Requirement: Verify whole-book prose and chapter recovery in the twenty-chapter trial

本次写章恢复修复的正式验收 SHALL 通过正常 Writer、作者规定的空白试书配置、附件及原始提示和真实的 `gemini_for_test` 超高思考等级运行。每个试次 SHALL 使用独立编号的新书。模型自然停止且尚未生成 20 章正文时 SHALL 在同一会话发送「继续」，核对沿用正式稿件和稳定章节 ID。阻塞性故障 SHALL 按实际失败阶段、影响和恢复结果记录；解决后以可核对的新试次验证，不将持续故障、部分流或失败后的反复催写当成自然续写。

通过 SHALL 以完成本次约 20 章整书的范围为准，含至少 20 个不同章节的完整落盘正文、匹配的正式写入回执和完整故事收束；不能取较长未完成作品的前 20 章充当交付。检查稿件时 SHALL 核对正文中的章内衔接，确认未混入非叙事的整书规划、面向作者的模型提问或同一章情节的重复生成，并核实实际采用的官方来源与该书的扩写区分。通过试次 MUST NOT 发生阻塞性故障。目录、私有进度、流预览、非空计数、口头完成声明及脚本回归不替代真实交付。

#### Scenario: Continue after a natural stop and finish the requested book

- **WHEN** 指定配置的真实运行自然停止，现有正式正文不足 20 章，作者在同一会话发送「继续」
- **THEN** 核对续写从未完成工作推进。整个试次无阻塞，至少 20 个不同章节的正文、修订、写入回执和故事收束符合验收要求，稿件逐章核对无规划混入、作者确认语或同章重起，才记为通过

#### Scenario: Record a blocked or incomplete trial without counting it as a pass

- **WHEN** 取材、写章或其他故障使验收无法继续，或虽有目录及模型回报却未达成实际正文和质量要求
- **THEN** 保留实际结果及阻塞或缺口，记录该试次未通过；以修复后无阻塞且达到要求的真实试次作为通过证据

## MODIFIED Requirements

### Requirement: Contextual single-chapter drafting and continuation

作者 SHALL 能在同一 Harness 通过自然语言起草或续写指定章节，不选任务模式。写章 SHALL 根据目标选取当前可用的书籍信息、风格、相关前文、资料和计划，在长篇中按需用带来源的早期摘录或召回；缺少可选材料不阻止生成。不把计划、未提交片段或未来章节当成已经发生的情节。模型可通过普通只读工具补取必要原文，不要求证明特定读取流程。`draft` 不覆盖已存非空正文；`append` 只增加新正文；`replace` 只用于作者本轮明确要求的目标章。写章共用实时预览、取消、修订保护和最终 Markdown 提交。

写章工具实际派发的正文任务 SHALL 以当前稳定章节 ID、写作动作和适用的本章安排为交付边界，保留作者对该范围适用的视角、风格、情节、篇幅及资料要求。原整书任务的章数目标、资料准备和会话沟通 MUST NOT 成为正文请求的交付指令。`generate-novel` SHALL 引导主 Agent 将大纲、资料和目录交付到各自位置，将工作说明与作者沟通放在会话中；`write-chapter` SHALL 指导模型只交当前指定范围的正文。缺少可选的 `direction` 时仍 SHALL 能按目标章、动作及可用材料写作，不新增 Skill、阶段或范围登记条件。工具 MUST NOT 为这些正文质量约定增加写入门禁、自动裁剪或去重、强制审校模型或审批。

#### Scenario: Draft an existing empty chapter without a complete set of story materials

- **WHEN** 作者只要求写当前空章，已有目录，但没有补齐大纲或主体资料
- **THEN** Agent 可流式起草并提交该章，不要求补资料或启动整书，其他章节不变

#### Scenario: Append new prose without regenerating the saved body

- **WHEN** 作者要求接着某章现有结尾写，现稿版本仍匹配
- **THEN** 只追加新段，保存旧正文；取消或流未完成不提交截断内容

#### Scenario: Cancel a draft without partial prose

- **WHEN** 用户在新章或续写的预览完成前取消
- **THEN** 不将生成到一半的文本写入正文，已保存的旧稿保持原样

#### Scenario: A request for one chapter does not expand scope

- **WHEN** 用户在已有目录的小说里发送「只写第三章」且该章正文为空
- **THEN** 只调用写章能力补写第三章，不启用整书生成，也不创建其他资产或改写其他章节

#### Scenario: Dispatch a chapter-only prose task from a whole-book goal

- **WHEN** 作者请求整书创作并指定视角和取材要求，主 Agent 对该书中的一章调用 `book_generate_chapter`
- **THEN** 实际正文请求只交付该章范围内的叙事，保留适用于本章的作者要求和可用的选定资料；整书目标留在主 Agent 的编排中，不让正文请求交付大纲、回复篇幅说明或向作者确认下一章

### Requirement: Streamed chapter failures are distinguishable and non-committable

写章工具 SHALL 在收到协议认可的完整正文、并通过取消与受管版本检查后才正式提交。供应商明确触限、不完整流、本地篇幅保护、本地超时、修订冲突和取消保持独立分类。截断预览不得写为正式正文、已完成片段或进度。响应头后的暂态不完整流按现有单元规则，仅在未提交、未取消且必要前提仍有效时重取一次，与头前连接补发共用既有额外派发总额。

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
