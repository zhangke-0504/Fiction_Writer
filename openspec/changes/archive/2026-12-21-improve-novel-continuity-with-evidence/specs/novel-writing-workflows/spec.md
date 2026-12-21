## MODIFIED Requirements

### Requirement: Contextual single-chapter drafting and continuation

作者 SHALL 能在同一 Harness 通过自然语言起草或续写指定章节，不选任务模式。写章 SHALL 根据目标选取当前可用的书籍信息、风格、相关前文、资料和计划，在长篇中按需用带来源的早期摘录或召回；缺少可选材料不阻止生成。不把计划、未提交片段或未来章节当成已经发生的情节。模型可通过普通只读工具补取必要原文，不要求证明特定读取流程。`draft` 不覆盖已存非空正文；`append` 只增加新正文；`replace` 只用于作者本轮明确要求的目标章。写章共用实时预览、取消、修订保护和最终 Markdown 提交。

写章工具实际派发的正文任务 SHALL 以当前稳定章节 ID、写作动作和适用的本章安排为交付边界，保留作者对该范围适用的视角、风格、情节、篇幅及资料要求。原整书任务的章数目标、资料准备和会话沟通 MUST NOT 成为正文请求的交付指令。`generate-novel` SHALL 引导主 Agent 将大纲、资料和目录交付到各自位置，将工作说明与作者沟通放在会话中；`write-chapter` SHALL 指导模型只交当前指定范围的正文。缺少可选的 `direction` 时仍 SHALL 能按目标章、动作及可用材料写作，不新增 Skill、阶段或范围登记条件。工具 MUST NOT 为这些正文质量约定增加写入门禁、自动裁剪或去重、强制审校模型或审批。

`book_generate_chapter` 的工具描述 SHALL 提醒主 Agent：按照大纲推进不等于作者明确改设；涉及既有事实先用已见正文，仅在缺少依据时按需查证。发生冲突时，除作者明确改设外，若提供 `direction`，只交代已有正文能支持的当时状态。指引不要求反复回读已核实内容。

内置 `write-chapter` 的写作指引 SHALL 区分作者明确改设与计划、人物卡或创作安排，按故事时点推算、采用最近生效的状态，不按重复次数取舍，保留角色有意谎报或误认。揭示场景的指引 SHALL 区分每个角色原先知道的事实、此刻获得的新信息以及可向谁转述；通过已有行动、承诺或回应体现知情，首次公开不等于首次获知。涉及保密约定时，指引应允许用内心或读者能理解的动作表现，不以公开秘密证明知情。

以上要求约束送达的工具说明与内置指引，不承诺每次模型生成都正确。MUST NOT 新增工具、参数、返回字段、资料维护步骤、专用模型请求或审核结论作为写章前提，不改变 Harness 的调度、压缩、重试、提交权限和结束条件。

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

#### Scenario: Use an established fact unless the author changes it

- **WHEN** 正文提供了可推算年龄或期限的日期，人物卡与大纲重复了另一数值，作者只要求按计划续写
- **THEN** 主 Agent 可见的工具说明提示优先沿用有依据的当时状态，写章指引提示按原文推算，不以旧数值重复出现或排入章计划作为改设依据

#### Scenario: Respect retcons and distinguish an intentional false statement

- **WHEN** 作者明确变更一个日期，并要求角色对外故意少报、在正式记录中填写真实数量
- **THEN** 写章指引保留明确改设和人物有意谎报的例外，不要求把故意说错的话纠成客观事实，也不授权改写此前正文

#### Scenario: Separate knowing a fact from learning of its publication

- **WHEN** 角色与某人已私下联络多年，公开的消息中才出现那个人的姓名，另一角色只有未经证实的猜测
- **THEN** 正文请求的内置指引区分事先知道、猜测与新信息，提示让反应接上已有行动或承诺；可意外于公开的时机，不应以沉默或惊讶单独判定首次获知

#### Scenario: Keep disclosure and prior knowledge separate

- **WHEN** 投稿人公开笔名和本名的对应关系，现场有早知身份且答应保密的亲属、从未听过真名的记者，以及知道笔名却首次获悉另一决定的编辑
- **THEN** 指引要求区分各人所知和披露对象，允许以不向在场者揭密的方式体现旧知；公开姓名不自动授权公开亲属关系，对另一条消息的反应按其自身时点处理

#### Scenario: Keep continuity advice optional at runtime

- **WHEN** 作者开启或关闭可选指南，直接起草一个空章，未提供 `direction`、证据清单或专门的状态表
- **THEN** 合法调用仍能够通过现有工具完成，正文请求仍包含内置写作指引，不改变可选指南的开关语义；无新增必经读工具、额外审校、自动改稿或语义拒写
