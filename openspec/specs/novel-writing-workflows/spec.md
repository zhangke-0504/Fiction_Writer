# Novel Writing Workflows Specification

## Purpose

规范小说专用工具与写作技能，包含关联资料维护、基于前文的单章写作，以及由 Skill 驱动、可明确继续的全书生成。

## Requirements

### Requirement: Story consistency skill and project tools

小说工作区 SHALL 提供当前大纲、主体、伏笔、章节正文的只读取材和受管操作，以及内置一致性 Skill。Skill SHALL 指导 Agent 在相关修改后核对相互影响的大纲、资料和正文，区分计划与已发生状态，按作者目标选择实际联动修改并依据回执汇报。定点或独立保存 MUST NOT 要求不相关材料检查、模型语义裁决或固定同步步骤。作品工具验证可确定的数据引用，不把数据通过或保存成功等同于文学一致性。普通目录不依赖这组能力。

#### Scenario: Revise relevant materials without a mandatory phase

- **WHEN** 改动大纲会影响一条已有伏笔，另有一项无关主体可独立完成
- **THEN** Agent 可按需读取并调整确有影响的内容；无需在保存独立主体前审阅整书，无关文档不变

### Requirement: Reconcile a requested scope of existing story material in one active run

绑定作品的主 Agent SHALL 能在正常自然语言会话中发现并发起一致性校验或校验修订，覆盖作者指定的基本资料、主体、伏笔、大纲、章节目录、已有正文、这些内容的任意子集或整书。工具 SHALL 以当前作品的稳定文档 ID 处理指定范围，允许相关范围外文档作为只读证据。只读请求不写稿；明确要求修改时只改指定对象，不将样文、已有工作笔记或检查结果视为新写入授权。小型明确编辑继续可用，不以启动批量工具或加载 Skill 为前提。

批量一致性工具 SHALL 在同一次调用和同一 Run 中继续批次内外的工作，在范围还有可推进项时不因处理完一批就交回任务等待「继续」。工具 SHALL 区分计划和已发生的正文，不为配合已经过时的计划而无依据重写有效剧情；跨批次读取新证据或修改关联项后 SHALL 复核受影响对象。已核对、修订已提交、无需修改、空正文、未检查和仍待核对 SHALL 可区分。不能确认的矛盾 SHALL 可定位，不假装已经解决，也不阻止独立目标继续。只在作者停止、真正的故障使任务无法继续，或可处理范围结算时交还结果。

工具 SHALL 复用选定模型、既有保存和取消语义。进度记录用于回读和对账，不作为直接编辑的前置条件；一致性工作 MUST NOT 增加审批、强制审校子请求、语义写入门禁或 Harness 阶段机。被取消或中断的运行保留已提交稿件，重新打开不自动派发；作者明确接续时，以实际保存修订和剩余项对账，不按旧回执盲目写入。

#### Scenario: Fix all clues without changing their evidence documents

- **WHEN** 作者要求核对并修正全部伏笔，某伏笔的回收点要到后面的章中才能确认
- **THEN** 在同一次操作中利用后文和其它作品资料取证并回看该伏笔，只修指定伏笔；大纲、目录、正文和主体不被改写。日期或落点仍无证据的项单列待核对

#### Scenario: Reconcile linked book material across chapter batches

- **WHEN** 作者要求校验并修订整书，当前大纲仍保留旧计划，后续批次的正文确认了实际事件及前批次遗留的关联矛盾
- **THEN** 同一工具调用继续到后续批次，复核受影响的旧项，按实际正文和作者方向修正不一致的相关资料或正文，不在批次间等待继续；报告有效修改的实际回执以及无需修改和待核对项

#### Scenario: Keep independent results when an item cannot be fixed

- **WHEN** 某目标写入撞上作者新修订，或现有证据不足以选择哪一稿为准，另有独立目标仍可处理
- **THEN** 不覆盖新稿或编造证据，不因这一项拦住独立目标；结算时保留已确认提交和该项的实际原因，明确还有哪些工作未完成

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

### Requirement: Verify whole-book prose and chapter recovery in the twenty-chapter trial

本次写章恢复修复的正式验收 SHALL 通过正常 Writer、作者规定的空白试书配置、附件及原始提示和真实的 `gemini_for_test` 超高思考等级运行。每个试次 SHALL 使用独立编号的新书。模型自然停止且尚未生成 20 章正文时 SHALL 在同一会话发送「继续」，核对沿用正式稿件和稳定章节 ID。阻塞性故障 SHALL 按实际失败阶段、影响和恢复结果记录；解决后以可核对的新试次验证，不将持续故障、部分流或失败后的反复催写当成自然续写。

通过 SHALL 以完成本次约 20 章整书的范围为准，含至少 20 个不同章节的完整落盘正文、匹配的正式写入回执和完整故事收束；不能取较长未完成作品的前 20 章充当交付。检查稿件时 SHALL 核对正文中的章内衔接，确认未混入非叙事的整书规划、面向作者的模型提问或同一章情节的重复生成，并核实实际采用的官方来源与该书的扩写区分。通过试次 MUST NOT 发生阻塞性故障。目录、私有进度、流预览、非空计数、口头完成声明及脚本回归不替代真实交付。

#### Scenario: Continue after a natural stop and finish the requested book

- **WHEN** 指定配置的真实运行自然停止，现有正式正文不足 20 章，作者在同一会话发送「继续」
- **THEN** 核对续写从未完成工作推进。整个试次无阻塞，至少 20 个不同章节的正文、修订、写入回执和故事收束符合验收要求，稿件逐章核对无规划混入、作者确认语或同章重起，才记为通过

#### Scenario: Record a blocked or incomplete trial without counting it as a pass

- **WHEN** 取材、写章或其他故障使验收无法继续，或虽有目录及模型回报却未达成实际正文和质量要求
- **THEN** 保留实际结果及阻塞或缺口，记录该试次未通过；以修复后无阻塞且达到要求的真实试次作为通过证据

### Requirement: Story materials can be generated independently

绑定作品的主 Agent SHALL 能直接把所生成的主体、伏笔和大纲 Markdown 交给 `book_apply_changes`，按目标提供创建、补空、更新或大纲追加所需的字段和当前修订。资料保存 MUST NOT 发起另一个生成／语义审校请求、要求整书或逐项登记、依赖另一类材料已完成，或把非空已有说明当作补空目标。独立资料和只准备任务不启动章节正文生成。需写新章时可先保存当前章的目录条目作为目标身份；无需其他目标章或全部可选资料先就绪。整书若已委派规划调查，首次起草决定另遵循整书调查交接与最终回执规则，不改变独立材料的写入条件。未确定锚点的伏笔可先保存说明；不能伪造章节 ID 或准备占位章绕过关系。

#### Scenario: Save the first useful asset without scheduling the rest of the book

- **WHEN** 主 Agent 为当前任务生成一份主体或伏笔说明，或一段独立大纲，其他条目和资料尚未就绪
- **THEN** 该项通过受管接口直接保存并返回实际修订，没有隐含模型请求，且不等待剩余资料或 ID

#### Scenario: Plan a clue independently from its scheduled endpoints

- **WHEN** 作者要求资料准备而某条伏笔的适用章节尚未确定
- **THEN** 可以先新增说明及待定计划，不写无效字段或正文字节，也无需伪造目录

#### Scenario: A fill does not replace an existing description

- **WHEN** Agent 对已经有非空说明的目标提出补空，或者所读修订已改变
- **THEN** 不覆盖现稿；返回已存在或冲突等真实结果，后续独立目标仍可保存

#### Scenario: Generate an outline without populated assets

- **WHEN** the author asks only for an outline and the book has no populated subject, clue, or chapter prose
- **THEN** the Agent can compose and commit the outline through the existing outline write tool without generating those other materials or activating a whole-book goal

#### Scenario: Generate chapter prose without other story materials

- **WHEN** the author asks only for prose in a new chapter and the target chapter does not yet exist
- **THEN** the existing catalog-and-draft path creates and commits only the requested chapter entry and prose; no subject, clue, populated outline, or whole-book goal is a prerequisite

### Requirement: Relevant existing material informs independent generation

Agent SHALL 根据各目标和当前作者指令优先取用绑定作品中相关、当前可用的材料，在预算内保留可回读身份、修订和范围。书内来源发现、实际发送的原文、可回读引用及作者明确要求的材料 SHALL 保持可区分。可选来源空缺、无关修订变化、不完整的取材记录不得额外否决直接写入。作者明确要求但不可取得的材料 SHALL 被报告为缺口；不把 ID、搜索预览、推测或其他目标的证据说成该项原文，也不据此虚报任务完整。受管提交使用要改目标及实际操作依赖的机械前提，不锁住无关素材。

写作 Skill SHALL 指导 Agent 在采用实际查阅的网页设定时，把对应出处写入该主体、伏笔或大纲小节的 Markdown，随该内容一起提交，而不是只在完成总结里列链接。不自动附加未采用的来源；没有出处的合法独立写入不受影响。

#### Scenario: Save the official source next to the material that uses it

- **WHEN** Agent 从已派发的官方页面原文中采用一项设定，同时编写另一份不依赖该页面的原创资料
- **THEN** Skill 和写入工具描述指导 Agent 把网页链接和采用它的段落放进同一个 `body` 或 `append`；另一份资料仍可不带链接独立保存，受管工具不作引用审查

#### Scenario: Optional notes do not delay a usable result

- **WHEN** 作者要求补两份说明，有一份相关可选卡片空白、另一份需要的原始证据可回读
- **THEN** Agent 可用实际相关材料保存有效资料，不把空可选卡片作为开工前提；无法兑现的明确取材要求单独说明

### Requirement: Batch generation preserves per-target context and write outcomes

Agent 在相近目标间 SHALL 区分各自适用的取材，不将某项的来源虚报为其他项目的共同证据。受管批次保持现有有界输入合同，逐一返回可核对的提交、无需改动或失败原因。独立项如有无效引用、目标修订冲突或本地失败，MUST NOT 回退已有提交或拒绝无依赖的合法项。确定需要一起变更的同文档内容仍按现有一次提交边界处理，不把依赖操作伪装成独立。任何不完整的模型调用批次不得猜补或执行。Agent SHALL 能从实际结果缩小未完成批次或处理独立目标，不重做成功项，不把候选当成果。需承接前章的正文以已提交前章为依据，不能使用未提交片段作为跨章事实。

#### Scenario: Independent writes around a bad reference survive

- **WHEN** 一批请求有若干合法主体与伏笔，其中一个提交的关系指向不存在的章节
- **THEN** 无效项不提交并返回相关引用和原因；前后无依赖的合法项正常保存，各自的实际修订和提交可核对

#### Scenario: Retry only unresolved work after a provider limit

- **WHEN** 一个资料批次先前已有实际提交，之后新的主模型响应明确触限
- **THEN** 不执行截断响应；恢复后可选择较小的剩余单元，不重放已成功资料，也不强制进入另一套生成工具

#### Scenario: Generate multiple chapter drafts sequentially

- **WHEN** an authorized Run requests more than one new chapter and the first chapter is committed before the next chapter tool call
- **THEN** each call writes only its target chapter, the later request may use the newly saved earlier prose, and no uncommitted candidate is treated as established story fact

### Requirement: Skill-driven whole-novel generation

作者自然语言要求完成全书或未限定子集的 N 章故事时，同一个主 Agent SHALL 保留完整目标，按实际作品状态和适用的 `generate-novel` 指引规划，不缩成几个独立章而算整个目标达成。作者只要求指定章、局部增补或只准备资料时，Agent SHALL 遵循该目标，不自动写完整书或接管旧目标。Skill 可按需使用，不是写入条件。Harness MUST NOT 固定实现「大纲→主体→伏笔→目录→正文」这类阶段调度，不要求逐动作范围登记、一次生成所有目标 ID 或激活目标才允许写。

整书 SHALL 能按当前有意义的范围分批保存大纲、资料、目录和完整章稿，各类可独立交付时互不阻塞。已委派规划取材的整书任务，首次正式起草是依赖本轮规划调查结果和相关写入回执的决定，而不是与最后一批规划变更相互独立的动作。新增目录维持已有章节 ID 和相对顺序，当前所需的稳定 ID 可随本次写作分批建立。正文逐章使用现有流式能力，默认复用仍有效的非空稿件。完成核对应包括本次完整目标、作者要求的资料、有效目录和实际正式正文；一页、一个窗口、计划或全书目录不代表整书完成。运行可按既有边界续接 100 章、500 章与更长目标，不要求提前分配所有章 ID。

同一会话明确续写时 SHALL 核对目标和最新稿件、回执、有效断点，保留已有成果与作者限制。任一独立产物未完成应保留为缺口，不通过删除关联、重复建章、改写旧稿或降低总目标来模仿完成。仅打开会话不启动写作。

受管只读工具 SHALL 支持不翻页核对当前磁盘上的完整目录计数、已有正文与空章计数、非空资料计数和大纲身份。概览不发送正文，不改变写入、完成或续跑判定；Agent 可按需回读明确存疑的部分。

#### Scenario: Check preparation without paging the catalog

- **WHEN** 各准备项已保存且目录超出单页，作者暂时不需要正文
- **THEN** 一次只读概览可核对完整相关计数，包括确切的零正文；不重写稿件、不将概览当作提交

#### Scenario: Save useful work long before the last goal ID is known

- **WHEN** 一部至少 500 章的新书开始生成，只有初步纲要和近期工作位置，未来绝大多数章没有 ID
- **THEN** 主 Agent 可直接保存第一份合法产物并迭代；保留完整长篇目标，不以预登记进度冒充落盘

#### Scenario: Honor a preparation-only request

- **WHEN** 作者明确要求大纲、主体、伏笔和目录并暂不写正文
- **THEN** 在规定的准备范围内交付，正文不创建；直到新作者指令明确写作才执行正文工具

#### Scenario: A local chapter task is not a new whole-book run

- **WHEN** 会话有旧整书记录，作者只要求写一个指定章或一处场景
- **THEN** 仅处理当前目标，不要求旧整书激活，也不把本次局部操作冒充完成其余旧任务

### Requirement: Use attachment excerpts optionally in whole-novel writing

`generate-novel` SHALL 指导 Agent 按当前卷章和作者目标定向回读所选附件，并将适用的已采用设定按需维护到现有主体、大纲或伏笔。附件原作、本书采用的设定、计划和已发生正文 SHALL 分开理解，遵循作者当前指令与现有披露边界。是否回读、读哪段及何时保存由 Agent 依据当前任务决定；不要求先取材、先保存设定卡或先登记任务才执行其它写作操作。

写章工具 SHALL 接受可选的原文选段引用。取得且纳入预算的选段 SHALL 作为独立参考数据实际出现在适用的写章模型请求中，不能仅携带 ID、文件名或转述，不挤掉已有必需写作材料。引用缺失、变化或因预算未携带 SHALL 与实际已派发区分；不新增拒绝写章、提交或普通资料编辑的规则，不自动附带历史选段，不改动现有写入和回执语义。对作者明确依赖而未取得的证据，Agent SHALL 说明缺口，不声称已依据原文完成。

#### Scenario: Deliver the original excerpt to the later chapter after context projection

- **WHEN** 以附件为参考的整书任务继续到后卷，旧附件结果已被投影或移除，Agent 选用了适用于当前章的原文选段
- **THEN** 选段仍可按原引用取得；适用的真实写章请求带入原文而不仅是目录、文件名或上一轮转述，且不把附件后续情节当成当前章已经发生的事实

#### Scenario: Keep missing or over-budget excerpts from becoming a write gate

- **WHEN** 本次写章调用中的一个可选选段不可读或超过可用预算，但原有写作请求仍可以正常执行
- **THEN** 如实说明该选段未携带，写章与保存仍按现有规则执行，不为附件新增复核、批准或写入门槛

#### Scenario: Draft or save an independent artifact without selecting an attachment

- **WHEN** 会话存在旧附件，但本次写当前章、保存目录或主体时没有选用其原文，历史附件也可能已不可用
- **THEN** 此操作沿现有路径执行，不读附件、不新增登记或验证，也不让其失效影响提交

### Requirement: Generated foreshadowing uses canonical workspace references

书内工具 SHALL 支持查询可定位的稳定章节、主体和现有有效情节点身份。伏笔未确定埋设或回收时 SHALL 支持省略字段并将安排写为计划；已确定的结构化关系使用可解析的已有目标。作品现有有效引用继续可读；新增无效引用不提交，结果应定位受影响项。仅被作者要求的排期或关联未完成时，仍要报告该缺口，不把删掉字段、创建伪目标或计划文字冒充兑现。未定关系不得充当其它无依赖产物的前置条件。

#### Scenario: Attach a planned clue only after a real chapter exists

- **WHEN** 首次保存的伏笔没有确定章节，后来排期对应一个已经提交的目录条目
- **THEN** 可先看到说明，随后为同一份说明更新有效关系；不重建卡片或把排期当已发生正文

#### Scenario: Reject an explicitly broken reference without holding unrelated work

- **WHEN** 一项请求写不存在的章节或情节点 ID，另有可独立保存的稿件
- **THEN** 无效关系不进入 Markdown，Agent 可查真实 ID 或报告缺口；独立成果保留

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

### Requirement: Resume the pending chapter request after a transient connection failure

写章正文在收到响应头前发生符合 Harness 条件的暂态连接故障时，写章流程 SHALL 在同一写章调用中复用原正文请求和当前待写单元。连接补发及同一待写单元的其他恢复遵守 Harness 的五次额外派发总额。每次连接补发前 SHALL 复用现有核对步骤，检查取消、目标及已用来源修订、章节顺序和适用锚点。补发耗尽或核对受阻后 SHALL 以实际原因返回，保留已核对的完整片段、待写单元和已提交稿件。完整响应及最终稿件沿用现有验证和提交规则。

#### Scenario: Recover a pending prose unit after previous progress

- **WHEN** 此前的章或片段已有效保存，当前正文请求连续五次在响应头前遇到暂态连接故障，第六次返回完整正文，且各次派发前的核对通过
- **THEN** 原写章调用继续推进。已有片段保留原顺序，生成成功的片段计入一次，整章经现有提交检查正式写入一次，已有章的修订保持原值

#### Scenario: Preserve a chapter checkpoint when recovery stops

- **WHEN** 同一待写单元的额外派发额度用尽，或退避期间作者取消、目标或已用来源修订发生冲突
- **THEN** 仍受阻的待写单元正式提交数为零。已有正式写入和可恢复片段保留，失败或取消可定位到该章及原因，同一会话继续时核对当前修订与剩余工作

### Requirement: Durable progress and explicit continuation

整书和长章 SHALL 维护当前作者目标、可定位的剩余工作、实际提交及可用完整片段。可恢复输出触限按有界规则继续；失败、取消或退出保留已经提交内容和可用私有进度。仅打开会话、启动应用或重启 worker 不派发。停止或重启后，作者可在同一会话自然语言明确续写，无需重述或重新激活目标。

续写 SHALL 对照最新 Markdown、当前指令、可用断点及实际提交，跳过仍有效产物。目标或必要依赖已变化时，按当前修订重新取材或报告可定位冲突，不按旧计划覆盖。正式提交与进度更新之间中断时，以现稿和回执（如有）对账，不重复写入。沿用未改变的原始创作方向；新的作者指令优先。附件正文不随续写笔记复制；明确接续同一任务且仍适用时，Agent SHALL 能按原作者消息的持久引用定向回读，不要求重新上传、预登记或在重开时自动读取。

#### Scenario: Resume after chapter three fails and the application restarts

- **WHEN** 前两章已保存且第三章有私有完整片段，随后应用退出，再由作者在同一会话请求继续
- **THEN** 重开本身无派发；续写复用仍有效的片段和准备稿，前两章和目录稳定身份不变，第三章只有完整后才正式提交

#### Scenario: Avoid rewriting a commit made before its checkpoint

- **WHEN** 第三章 Markdown 已提交但在记录进度之前退出
- **THEN** 下一 Run 对账识别第三章已保存且仍有效，从后续缺项推进，而非重放生成或目录创建

#### Scenario: Preserve current author direction and revisions

- **WHEN** 停止后原目标文档变更，作者继续时又明确改变部分创作方向
- **THEN** 按新方向与当前修订处理剩余工作，不覆盖人工改动或把已失效片段当成可续写证据，不因旧任务记录自动回读附件；有新指定来源时以新指令为准

#### Scenario: An application restart preserves a complete fragment without restarting the job

- **WHEN** 第三章某个完整片段已保存到私有断点，随后作者停止任务或应用／worker 退出，且第三章尚未正式提交
- **THEN** 重新启动和打开会话时没有自动模型请求或稿件写入。作者在同一 Session 要求继续后，系统核对目标及来源，复用仍有效的片段，补写剩余部分并提交一份完整第三章。

#### Scenario: Reread the original generation reference after an explicit restart continuation

- **WHEN** 一项以附件为取材依据的整书任务已落盘部分章节，应用重启后作者在同一会话明确继续该项任务，没有重新附加文件
- **THEN** 重开不自动读取旧附件；续接后可按原作者消息所指的 ID 找回适用于剩余工作的原文，不要求注册目标或保证工作笔记存在，仍有效的章节和目录不重做

### Requirement: Required writing context is actually included in chapter requests

单章和整书 SHALL 共用写章内容构建能力，按当前目标、相关前文、场景安排及作者要求选择有来源的材料。作者本轮明确指定且该项交付实际依赖的必需材料 SHALL 在适用生成请求中实际提供；预算不足或资料不可得时说明受影响目标和原因，不把名称、ID 或没派发的原文视作已提供。优先裁减可选来源；缺少无关或可选资料不挡住写作或其他独立目标。实际派发和要求的来源可区分，不要求为每次保存创建主 Agent 已读证明或语义裁决。

取材 SHALL 区分已发生事实、作品级设定、计划和当前章可披露的线索。按目标章使用已有的披露信息，未到回收点时不将已明确标记的隐藏事实或后章实际事件当作可见前文；共享短词、实体名或引用不使剩余可用说明成为空。可回读且文档未变的资料可复用，正常保存不依赖无关素材修订不变。引用和同次写入依赖的确定性规则仍适用。

#### Scenario: A tight budget retains required context but omits optional notes

- **WHEN** 本章明确以一份相关设定为依据，此外有大量无关资料和空卡
- **THEN** 实际正文请求携带所需原文或有效摘录，不止名称；空可选卡不阻止派发，装不下明确必需的来源时报告原因而不虚称取用

#### Scenario: A setup chapter does not inherit a later payoff as a fact

- **WHEN** 当前章是埋设，未来章和资料中有已标明的回收内容
- **THEN** 实际写章上下文区分可用线索和计划，不把未来事实提前当成已发生，同名词不会导致前文或可见线索被误报为缺失

### Requirement: Writing inside existing chapters respects both continuity boundaries

`insert` SHALL 用当前章修订及能唯一定位的旧文锚点，取得两侧可用上下文，仅插入完整新增段落。续写 SHALL 在目标章结尾追加；有可用的已存后接正文时，把相关后接内容作为衔接参考，不将后章当成已发生。主 Agent 按作者意图采用前后文和披露条件；衔接或文字质量问题可检查、说明或按需修订，不是额外提交否决器。锚点或版本冲突仍不提交，不能自行整章替换、改写邻章或移动伏笔引用来消除阻碍。

#### Scenario: Insert complete prose without a candidate quality veto

- **WHEN** 作者要求在两段旧正文之间增补，目标修订及锚点有效且得到完整候选，候选存在可能的措辞回声
- **THEN** 写章工具可保存新增段落，不触发必经质量重试或额外模型否决，两侧旧稿保留；Agent 可随后读回并作定点处理

#### Scenario: Preserve neighbors across a stale insertion anchor

- **WHEN** 插入期间目标章被作者保存了新修订，或旧文锚点不唯一
- **THEN** 不提交此插入、不迁移到模糊位置、也不改邻章；同一 Agent 收到可定位的前提失败

### Requirement: Incremental mid-story entry connects assets outline and actual prose

当作者直接要求或在同一会话明确采用包含新角色、物品或线索的方案，主 Agent SHALL 能按剧情和实际约束选择涉入的主体、伏笔、大纲位置和正文动作。关联使用不同且有效的稳定身份，作者要求的关系数量、迹象先后和场景目标仍是交付条件，不转为写入前登记或审校。工具 MUST NOT 按作者关键词、章数固定分段、或本次必有新卡来选位置或放行。资料、大纲与章稿分别回报；仅保存准备内容不算完成正文增补。

既有章可在当前修订和唯一锚点处逐个 `insert`，复用有效存量资料，旧文不被覆盖；作者另有明确旧文修订时可定点修改。正文与大纲／资料的联动 SHALL 由主 Agent 按本轮目标和实际提交决定；可回读的正文支撑“已发生”状态，未发生的回收保持为计划。可使用直接受管更新或定点修改调整相关说明，不要求注册同步动作、隐式再生成或语义授权。一次提交不冒充另一个目标的完成；失败由同一 Agent 定位，不因此改动无关稿件。

#### Scenario: Add an antagonist without rewriting earlier prose

- **WHEN** 作者明确要求新增与多个现有主体有关联的反派，并在中期留迹象、后期才出场
- **THEN** 可按真实剧情逐项保存资料、大纲及多处新段，中期迹象与后期登场各有对应正文，旧文和无关资料不变；不凭提示词或固定章区间自动下发写入

#### Scenario: A committed scene and an uncommitted note remain separate outcomes

- **WHEN** 章内新增段已提交，但关联说明的后续更新有修订冲突
- **THEN** 保留正文和其它已存产物，说明调整仍是待办；不凭该正文宣布资料已同步，不覆写作者资料

### Requirement: Apply explicitly scoped local edits to chapter prose

绑定作品的主 Agent SHALL 能按当前作者的直接或同会话明确承接指令修改已有章节正文；仅讨论、只生成新文或禁止修改旧稿的请求不得扩大成旧文修订。工具接受目标章、当前修订和基于当前快照唯一定位且互不重叠的替换项（支持基于服务端标注段落号的块区间 `blocks` 替换，并兼容显式精确文本替换）；不再限制单次修改块数量、单块字符数或整章修改占比上限。失败时本次同章修改不部分提交；成功使用共享写入、取消、版本保护、审阅 diff 和通知规则。无需登记 `part`、单独已读证明、额外模型裁决或人工确认。含歧义、旧版本或范围不适用时不修改原稿；通用资料写入不替代正文修订。

#### Scenario: Save a precise edit without an approval model

- **WHEN** 当前作者请求改某一处正文，修订工具提交正确当前修订及唯一段落区间或唯一锚点
- **THEN** 只修改该片段，返回实际新修订及回执，不再通过语义模型同意才能写入

#### Scenario: Move two non-overlapping parts in one chapter

- **WHEN** 明确的段落调整通过一次同章提交两处确定、非重叠修改
- **THEN** 验证均成立时一次保存；任一目标含糊、越界、冲突或取消时本次同章修改零提交，两处不可部分修改

#### Scenario: Save multi-block or full-chapter prose revisions in one call

- **WHEN** 当前作者请求调整某章多处关联情节或重写该章，修订工具提交正确当前 `revision` 及合法互不重叠的段落区间 `blocks`
- **THEN** 工具一次验证并保存全部改动，返回实际新 `revision` 及回执，不再因超过 3 处、600/1200 字符或整章 1/3 占比而拒绝

#### Scenario: An old quote is not permission to overwrite

- **WHEN** 作者只讨论插入方案，或改稿指令中的修订已被新保存替代
- **THEN** 不修改旧稿，分别体现只读结果或确定性冲突；不存在审校否决事件或旁路覆盖

### Requirement: Shorten one paragraph gap within a scoped chapter patch

当前作者要求或明确承接该项时，正文补丁 SHALL 支持以当前版、前段末尾及后段开头的精确单行短文将一处空白缩到一个空行。一次只处理一处，不与普通补丁批次混用。仅定位到一对唯一、直接相邻的顶层 Markdown 正文段落时把至少 3 个连续 LF 的纯分隔符缩至 2 个 LF。含 CR、空格、制表符、嵌套块、代码块或模糊匹配不改。保留段落、其他空白、字段和文档字节；不使用全章换行归一化。

变更 SHALL 经共享版本校验、取消、提交和通知。无需逐项登记或语义裁决。若已满足、歧义、版本冲突或取消，返回真实结果，不记成一次写入。

#### Scenario: Shorten exactly one separator in the current revision

- **WHEN** 唯一相邻正文间有 6 个 LF，作者要求将该处收为一个空行
- **THEN** 仅删除该处的 4 个 LF；提交与新修订可核对，不调用审校或重排同章其他字节

#### Scenario: An ambiguous or already correct gap produces no write

- **WHEN** 两侧锚点有多个匹配、不是规定的纯分隔符、已是一个空行，或目标版本已变化
- **THEN** 不猜位置、不修改或虚报修订，分别报告无法定位、无需改动或冲突

### Requirement: Clean a proven echo only inside a same-run committed insertion

若本轮写作指令允许润色本次增补，主 Agent SHALL 能在确有提交的新增片段中定向清理相邻旧文回声。先按实际回执及当前稿件定位本 Run 新增内容，只对同时可确认是回声的新增部分提出普通精确补丁；不是必经阶段或专用模型裁决。不可定位、版本冲突或无法判断是否重复时保留该段，报告需处理项。不暗中删除原稿、其他插入或整章；独立修改旧稿仍依赖当前作者指令。大纲和关联说明如确受影响，分别核对实际需要与更新回执。

#### Scenario: The same run edits its own committed echo

- **WHEN** Agent 在获得提交回执后发现自己的新增段开头复述旧文，当前修订仍有效且作者目标允许该处理
- **THEN** 可按通常精确补丁只删除新增中的重复内容，保留旧文和其余新增；无必经的清理工具或再次生成

#### Scenario: Do not reinterpret an old insertion as current editing authority

- **WHEN** 只有旧会话回执、当前片段已被作者改动或作者禁止进一步修改
- **THEN** 不据此清理或回落到整章重写，无关同步也不因此标为完成

### Requirement: Fact-only correction of newly drafted chapters in the same run

主 Agent SHALL 能按需用定点工具勘误本 Run 自空白写入且已有提交回执的新稿。勘误依据当前可回读的前文与目标版，限明确的事实矛盾及其短修订，不把未确认情节当成事实。工具使用普通修订与唯一锚点规则，不进行额外语义审校；Agent 不因生成或续跑自动获得对复用旧稿、另一 Run 稿件或作者已修改版本的勘误范围。既有作者限制优先。章节已保存、勘误实际提交和问题待核对分别汇报。

#### Scenario: Fix a new chapter's conflicting reference without a new review request

- **WHEN** 早先的已存正文给出可核对事实，本 Run 写成的后章有可定位相反表述
- **THEN** Agent 可按作者目标发出当前修订的局部事实补丁，不重写整章，不加裁决请求，实际提交另有回执

#### Scenario: A reused draft is not implicitly editable

- **WHEN** 发现的矛盾在复用旧稿、其他 Run 的稿件或作者已改版的稿件中，且未另收到当前修订指令
- **THEN** Agent 报告需核对事项，不把本轮生成授权扩大为旧稿写入

### Requirement: Humanize existing chapter prose on explicit author request

绑定小说的主 Agent SHALL 能发现并调用已有单章润色和新增的多章或整书润色能力，将作者要求的自然化润色理解为修订已保存正文，而非起草、续写或重新创作。意图及范围 SHALL 由同一个主 Agent 根据当前指令、明确承接的上下文和选中章判断；后台 MUST NOT 按用户原话匹配任务模式，也不得在生成后自动润色。普通目录和只读委派任务不获得此写工具。

单章操作 SHALL 限于本书当前既有非空目标章。点名多章或明确要求全书时，工具 SHALL 在一次调用、一个 Run 中按章节目录的稳定 ID 逐章处理受请求覆盖的既有正文，不在章节或批次之间等待作者重复指令；不补空章，不创建章节，不改其它作品、主体、伏笔或大纲，不把新增章自动纳入当前请求。只有明确指向选中章时才能据此确定范围；不能确定时澄清，不默认整书。仅讨论、分析或给建议 MUST NOT 触发写入。作为样文的章节不自动成为修改目标。

#### Scenario: Interpret equivalent requests in the normal Agent loop

- **WHEN** 作者分别要求「把第三章的 AI 味收一收」和「第三章读起来太像模板，想让它自然些」并明确要落稿
- **THEN** 首次主模型请求先于任何专用操作，由主 Agent 发现并选择相同的章节润色能力；无关键词后台触发，也不改变第三章以外的稿件

#### Scenario: Target a set of existing chapters without filling gaps

- **WHEN** 作者要求润色指定的若干章，或明确要求全书，范围内既有已写正文也有空章
- **THEN** 工具在同一次持续运行中只对受请求覆盖的非空章逐章处理；空章、其它稿件和章节目录保持不变，空章不计为已润色

#### Scenario: Do not infer authorization from a review-only or ambiguous request

- **WHEN** 作者只要求分析哪些正文显得生硬，或提出执行润色却没有可定位的目标范围
- **THEN** 分别提供只读结果或询问范围，不调用章节写工具，不解释为全书润色

### Requirement: Dispatch complete Humanizer instructions and saved prose

Writer SHALL 提供改编自上游 Humanizer 的内置 `humanizer` Skill，保留核心编辑流程、26 类判断信号、示例及不应修改的情形。信号用于判断表达是否机械，不作为词语黑名单。润色 SHALL 保持原稿的语言、叙事视角、事件和顺序、角色关系及口吻、伏笔与揭示时机；不因润色编造细节。自然、刻意或有叙事作用的写法不要求改动。未选样文时以目标正文和适用作者方向为准，不自动把其它消息、附件或个人设置当作样文。

作者指定样文时，Writer SHALL 支持本会话粘贴的原段落、本作品指定章节的已保存正文，以及本会话已选的文本附件。工具 SHALL 复用同一次任务开始时取定的完整代表性段落，不在每次生成前重选样文；大附件按需从原文件读取，不全量装入模型请求。Skill SHALL 指导模型先读样文，匹配节奏、句长、措辞、标点、开头与过渡；样文中刻意的表达优先于通用的去模板规则，但不得借入样文的人物、事实和剧情，也不得改变目标稿的写作要求。样文章后来被改写或主模型上下文被压缩，不改变已经取定的样文。

每个润色请求 SHALL 复用本轮发送时选定的同一模型配置，通过已有协议适配器派发。实际请求 SHALL 携带完整适配指南、当前单元的原稿全文、适用作者约束及本任务所用的样文原段落（如指定），区分指令、样文和目标稿件；只取终稿正文。不强制主 Agent 先显式加载指南或先读全稿，不换模型、不生成独立风格档案或增加独立审校请求。日志区分指南加载、样文实际派发和实际提交，不记录正文、完整指南或样文内容。

#### Scenario: Apply a long guide and the selected Session model

- **WHEN** 作者用某个已选模型配置润色能一次装入预算的一章，随后切换下拉选项
- **THEN** 本 Run 的正文请求仍使用发送时的配置，实际请求带上完整指南及该章全部可编辑原文，不以摘要、分析或修改建议代替终稿

#### Scenario: Cover a long chapter without silently shortening the guide

- **WHEN** 完整指南、指定样文和可编辑正文不能同装入一次普通请求，但可以和任一可处理的正文单元共存
- **THEN** 沿用现有预算和有界恢复，按自然边界分段；每次仍带完整指南、同一份样文和当前单元原文，衔接文本只读，按原顺序拼接所有完成单元

#### Scenario: Preserve the original when the minimum request cannot fit

- **WHEN** 当前配置连完整指南、指定样文（如有）和最小可处理正文单元都无法容纳
- **THEN** 返回可定位的预算不足原因，不发送截断指令、不悄悄去掉样文、不更换模型、不改该章原稿

#### Scenario: Apply voice from the selected sample without copying story facts

- **WHEN** 作者明确提供粘贴样文、指定第一章正文为样文，或指明本会话中的大文本附件为样文，并请求润色既有章节
- **THEN** 各来源都能作为与目标正文分开的真实段落进入润色请求；样文的特有标点和行文节奏可以保留，目标的剧情、人物、视角与揭示时机保持原稿，不把参考文件作为编辑目标

#### Scenario: Keep the original sample when polishing its own chapter

- **WHEN** 作者要求参考第一章并润色整书，任务也提交了第一章的润色，或早先在对话中说明样文的消息被投影压缩
- **THEN** 后续章节请求仍携带任务开始前选定的第一章原文段落，不改用第一章的新版本，不依赖主模型回忆旧文字

### Requirement: Commit only complete chapter humanizations against the base revision

工具 SHALL 在读取目标章时取得基线修订，保留章节标题、顺序、字段、关联及正文中的受保护 Markdown（例如代码、注释和链接目标）。所有目标单元取得完整结果后，SHALL 只提交拼出的目标章正文，复用既有受管版本化写入、取消、通知和 Run 审阅归属。空输出、部分流、超限或失败后的未完成单元 MUST NOT 成为正式正文；取消或修订冲突 MUST NOT 覆盖当前已保存稿件。相同正文 SHALL 返回无需改动而不造出修订或审阅项。实际改动进入提交后差异审阅，不等待审批，不设语义质量门禁。

#### Scenario: Save a complete body change without changing chapter structure

- **WHEN** 现有章节包括标题属性、正文段落和受保护的 Markdown 内容，且全部润色请求完成并基于当前修订
- **THEN** 只提交完整的正文改动，保留字段和受保护内容；实际新修订、工具回执及审阅项一致

#### Scenario: Do not turn an interrupted result into a partial chapter

- **WHEN** 长章后续单元断流且恢复未完成，或者作者在提交前改稿或取消
- **THEN** 不用已有部分结果覆盖该章，分开报告未完成、取消或冲突；其它章已经完成的真实提交不受影响

#### Scenario: Leave already natural prose unchanged

- **WHEN** 终稿正文与保存版本相同
- **THEN** 如实返回 `unchanged` 和当前修订，不产生正式写入或待审改动，不为了制造差异而重写

### Requirement: Track independent humanizations and resume only on author instruction

多章或全书请求 SHALL 依据本轮目标、每章实际提交修订或已处理无需修改的回执报告进度。空章、未完成、未尝试和已处理 SHALL 可区分；既有正文数量不能证明已润色。单章失败或冲突后 SHALL 保留原因并继续仍可独立推进的章节，不把一个未完项或部分流报告为已润色。不把旧任务对同一章的处理结果自动计作新任务完成。

中断或重开 Session 不自动修改；作者明确继续时，对照现稿与可用回执，跳过仍有效的已完成章，重新读取未完成章，不能用旧基线覆盖新稿。选用会话附件时 SHALL 能从保存的原引用重读原选段；文件缺失或样文已不匹配时，报告具体原因与已有进度，不更换样文或改为不带样文的润色。已取定样文的在途任务不依赖逐章读取原附件。核对无证据时不宣称完成，不要求全书预登记或独立 Harness 状态机。

#### Scenario: Resume the unfinished chapters without rewriting the earlier results

- **WHEN** 同一 Session 的多章润色前几章已有可核对的处理结果，后续一章失败或停止，作者重开后明确要求继续
- **THEN** 重开本身不派发；明确继续后只处理原授权范围内的未完成项，保留仍有效的已完成章，分别报告冲突和真实处理结果

#### Scenario: Reread the same attachment sample after context projection or restart

- **WHEN** 选定的样文附件仍在原位置，旧消息文本不再随模型上下文发送，或作者重开同一会话后明确续接未完成的任务
- **THEN** 样文来源仍可从原作者消息上的引用恢复，润色请求带同样的真实选段而非文件名或记忆摘要；原文件正文没有复制进聊天历史

#### Scenario: Report unavailable source without using the wrong voice

- **WHEN** 作者明确续接，而原附件已删除、移动或对应选段已不匹配，且没有任务仍持有原样文
- **THEN** 指明样文不可用并保留已完成章，不拿新文本充作原样文，不替作者另选参考，也不自动重写已有稿件

### Requirement: Locate and page bound-book manuscript evidence on demand

绑定小说的主 Agent SHALL 能按需发现当前作品的索引、限量文本搜索和定向原文分页能力。目录和索引默认只给有界元数据；完整资料需要显式请求分批取得。文本搜索 SHALL 给有界、可翻页的命中预览与来源，不将未完成的搜索报成确定无命中。查询只使用当前绑定作品，不把普通目录会话变成书稿会话，也不按作者措辞自动预取、查章或把书稿预先注入首个模型请求。

原文分页 SHALL 告知文档类型及 ID、修订、精确原文和实际范围；限量读是默认行为，显式请求大长度仍须受页预算约束。下一页从实际展示范围之后继续；部分结果、末页和预算不足未携带原文 SHALL 可区分，不能跳过未送达文本或把预算不足伪装成空末页。版本变化时 SHALL 有足够的修订信息让主 Agent 重新定位，不能把不同版本拼成同一版原文。搜索命中只供定位，不代表原文锚点或全文已读。

#### Scenario: Find evidence without reading entire chapters by default

- **WHEN** 绑定小说的主 Agent 请求索引或搜索现有材料，再按真实文档 ID 定向取原文且省略长度
- **THEN** 索引不附带大段正文，搜索仅给可定位的有限结果，定向读取只带有限原文及当前修订和范围；未返回的部分可继续读，不混入其他作品或写入状态

#### Scenario: Continue from the page actually shown to the model

- **WHEN** 长原文页因单条或同轮预算缩短，主 Agent 使同一修订继续翻页；对照变体中作者已在两页间修改稿件
- **THEN** 同版续页从实际已携带原文结束处连续读取，边界不破坏字符；预算未携带原文时可单独重读同一位置；更新版被标示为不同修订，不能与旧页合并用于修改

#### Scenario: Read required long assets in bounded pages

- **WHEN** 作者要求更新资料时采用当前大纲及指定故事资料，有短资料、超长资料和未读页
- **THEN** 主 Agent 可以显式分页取得完整的短资料，并按 ID 分段取得长资料，未读项仍可定位；目录、部分页或结果引用不计为完整原文，实际落盘仍按提交记录核对

### Requirement: Count only dispatched manuscript ranges as read evidence

报告或使用主 Agent 已读证据时，SHALL 区分实际送入该 Run 主请求的同文档、同修订原文范围，与内部预读、未派发页、被裁掉部分、搜索预览或只读子任务发现。派发表示交给传输层，不证明模型采用内容。上下文压缩不能把已派发范围变成新版本证据。定位性引用、目录和子任务报告可以帮助当前 Agent 找原文；不得作为已读或正式提交的替代。此记录不构成额外写入前置审核；实际修改仍按当前稿件、修订和锚点确定是否可执行。

子任务报告引用定位到的书稿片段时 SHALL 提供文档类型、ID、修订和范围；无法定位时标明未查项。主 Agent 对仍需核实的原文定向按当前修订回读，已实际派发的同版范围可继续作为该版证据。

#### Scenario: Deliberately omitted text is not counted as delivered manuscript

- **WHEN** 原文已内读或由子任务定位，但相关范围因预算未派发给主 Agent
- **THEN** 不记为主 Agent 已读，可按实际需要回读，不虚报使用或写入；合法的确定性写入不因缺少单独的阅读凭证而被拒绝

#### Scenario: Keep the correct provenance after compaction or a revision change

- **WHEN** 已派发部分随后被压缩，或作者更新了其来源
- **THEN** 原派发证据仍对应旧范围及旧版；需要新版原文时重新定位，不声称已向模型发送新版

### Requirement: Start an explicit whole-book continuation from the saved session goal

同一书、同一会话有未完成目标时，作者本轮明确继续，Harness SHALL 给同一 Agent 必要原指令、适用目标进度和可回读引用。旧完整或部分登记记录只作上下文：保留原总目标及已知稳定 ID/顺序，未形成的 ID 可逐项落盘。再按最新 Markdown、实际回执及有效断点跳过已满足工作。无新登记、激活或固定短语；无笔记不拒绝一个可从会话和现稿明确定位的继续请求。

作者仅打开会话、只读、只处理局部、已改变目标或存在无法消解的实质指代歧义时，MUST NOT 自动续写旧整书。新指令优先；不能根据旧授权、笔记或助手说过的完成率重放写入。

#### Scenario: Resume a legacy partially registered whole book without finishing registration

- **WHEN** 作者在原会话明确继续一部持有旧分页目标、部分目录、已存资料或部分正文的书
- **THEN** 保留总目标、已知 ID 及仍有效产物，基于现稿保存下一缺项，不重建目录、不要求补齐未来 ID 才开写

#### Scenario: Saved whole-book history does not take over an unrelated request

- **WHEN** 会话有旧进度，作者只要求查看结尾或修改某条资料
- **THEN** 按当前动作处理，不自动续写或修改整书目标

### Requirement: Apply an exact edit to an existing story asset description

主 Agent SHALL 能在当前作者要求修改时，对既有主体或伏笔的当前修订提交原文和替换文本。工具 SHALL 按当前修订与唯一锚点执行精确修改，保留目标外段落、字段和引用；无变更时不写入。不得要求预登记同一补丁、另派语义核验模型或因落点无法定位自动改用全文重写。缺失、歧义、取消或修订冲突 SHALL 回到同一 Agent，其他独立提交保留。

#### Scenario: Replace one quoted line without an earlier registration

- **WHEN** 作者要求修改一份已存主体说明，主 Agent 以当前修订和唯一原文提交替换
- **THEN** 仅替换指定片段并返回提交回执；没有范围登记和语义裁决

#### Scenario: Keep a precise edit pending instead of overwriting a new revision

- **WHEN** 作者在 Agent 读取后保存新修订，或待替换原文不再唯一
- **THEN** 本项不得覆盖或退回全文重写；返回实际原因和可定位的待办，其他工作不受影响

### Requirement: Preparation-first and direct large-book delivery are verifiable

正式整书验收 SHALL 使用正常 Harness、隔离的实际书稿和指定真实供应商。SHALL 先验证同一作品内「只准备」一次运行完成、大纲／主体／伏笔／至少 500 章目录正式保存且无章节正文；再以同一会话继续该目标，复用目录和资料，核对 300 个不同章节的正式正文及回执；无未解决的阻塞性报错即可按验收阈值主动停止，不宣称这本书已完成。通过之后，SHALL 在另一本空白书中独立验证直接生成恰好 100 章整书，不预制目录或沿用前一本的状态，不额外限制每章字数。实际要求外部取材时，以已查阅的要求来源和可回读资料核对，不把来源计划或第三方替代项算作完成。

第一阶段 SHALL 不靠追加作者指令补足。其余阶段仅主 Agent 正常自停、无未解决的阻塞性错误且仍有可定位剩余工作时，可以在同一会话自然语言继续。阻塞故障、卡死和反复无有效进展不算此类继续。两条路径的成功均以落盘正文、稳定目录、必要资料及实际回执为准；脚本回归验证产品行为，MUST NOT 代替正式真实供应商验收。

#### Scenario: Finish a large book after one preparation-only run

- **WHEN** 作者使用指定资料和真实配置，先要求准备至少 500 章所需的大纲、主体、伏笔和目录且不写正文，之后以同一会话要求写完整书
- **THEN** 准备在一个 Run 内可核对地完成且无正文；随后已有目录和资料被复用，无阻塞地提交 300 章正文时验收方可主动停止；正常自停后的继续不重写已完成章

#### Scenario: Deliver a second large book from an empty workspace

- **WHEN** 上一条路径通过后，作者在另一新书从零直接要求生成完整作品
- **THEN** 不用第二条阶段指令、预制资料或旧会话。完成时恰好 100 章的目录、正文及所需资料实际落盘；任一阻塞失败不能靠手工反复继续宣称通过

### Requirement: Verify both book-wide maintenance workflows against saved results

整书一致性和带样文整书润色的规模验收 SHALL 各使用正常 Writer Session、指定真实供应商配置和完整的独立作品副本。从一次作者发送启动，每项功能的一个 Run SHALL 连续处理至少 100 个不同的既有非空章节，不依赖追加「继续」或用故障打断再续跑拼接进度。用户的完整原作品文件 MUST NOT 被写入。脚本供应商和局部测试 SHALL 用于回归，不能代替真实规模案。

每个计入的章节 SHALL 有本项任务的可回读结果：一致性有实际检查及结论、相关修订与回执，润色有样文派发证据及完整提交或真实无需修改。空章、未尝试、待核对、重复提交和模型口头总结 MUST NOT 计数。100 章是验收线，不是工具上限。达到阈值后主动停止仍在运行的任务，或完成全部范围，SHALL 分别报告；未解决的阻塞故障 MUST NOT 被当成达到阈值后的验收停止。

#### Scenario: Establish real single-run scale without altering the original novel

- **WHEN** 两个独立副本分别收到一次整书需求，真实模型各自处理到规模验收线，验收在隐藏窗口或通过接口观察
- **THEN** 各自能从进度、实际派发和落盘修订确认至少 100 个不同章节的有效结果，没有未解决的阻塞性错误或额外的继续消息，原小说内容不变；主动停止时只记规模通过，不宣称整书已经完成

### Requirement: Apply complete Chinese prose references to chapter generation

Writer SHALL 随包提供试写采用的五份中文章节写作指南全文及许可。在从单章、多章或整书调用写章工具时，起草、续写、插入和明确重写 SHALL 共用总开关和前五篇正文指南的逐篇选择与已保存内容。第六篇大纲模板及其适用说明 MUST NOT 随写章、分段规划或回读请求自动附加。已保存的本书大纲仍按原有取材规则使用。只附加适用、可用且完整装得下的篇目，每篇至多一次。没有篇目入选时不附加适用说明。作者当前指令、章节范围、真实前后文、已存风格和正文格式 SHALL 优先。参考不适用时不得为了模仿示例而添加正文外的引子、解释、评分或不获授权的改稿。指南 SHALL 非阻塞。个别篇目不可用或放不下时继续尝试其他篇目，没有合适篇目时使用短 Skill。不能挤出原请求已纳入的事实资料或降低原输出预算。不增加模型往返、审批或写入条件，不改 Humanizer。

#### Scenario: Draft or rewrite a chapter with full prose guidance

- **WHEN** 作者要求起草、续写、插入或重写当前章，五篇均为默认启用且写章请求有预算容纳五份指南
- **THEN** 实际章稿请求包含完整指南、适用说明和当前写作边界；既有提交方式与修改范围不变

#### Scenario: A small writing budget keeps author context intact

- **WHEN** 原写章请求可派发，但五份指南全文放不下
- **THEN** 只附加按预算选中的完整篇目，若一篇也放不下则用短 Skill 正常派发。原先带入的写作上下文和输出预算不变，派发证据不把短指令或部分篇目当作全文

#### Scenario: Use an edited selection in all chapter actions

- **WHEN** 作者仅启用自定义对话指南与已清空的人物塑造指南，依次在单章和整书任务中起草、续写、插入或明确重写，预算充足
- **THEN** 各实际正文请求仅携带一次自定义对话指南和适用说明，无旧版、关闭或空白篇目。原文保留范围、修订和提交方式与对应动作一致

#### Scenario: Continue writing with guidance off

- **WHEN** 作者关闭总开关后在原会话明确继续整书，或单独要求写一章
- **THEN** 实际正文请求无内置或自定义指南及适用说明。仍按作者要求、现稿和适用的断点写作，核对正式提交，未完成的章不计作交付

#### Scenario: Keep chapter guidance independent of planning

- **WHEN** 六篇均勾选，主 Agent 已经在规划时参考了大纲模板，随后写作多章
- **THEN** 每个实际写章请求仅以正文五篇为候选，不继承模板。若作者只勾选第六篇，正文请求只保留短工作流及适用作品资料，无参考说明

### Requirement: Guide authored chapter edits without additional model requests

Writer 的写章 Skill 与精确补丁工具 SHALL 指导主 Agent 在作者明确要求文句修改时参考同章原文、保留叙述声音和前后衔接，只在指定片段写替换文本。词句、事实、格式或段间空白的精确修正不能顺带改写其它正文。精确补丁 SHALL 保持现有参数、修订保护和直接提交，不增加后续改稿、审校或润色调用。

#### Scenario: Improve only the author-selected passage

- **WHEN** 作者要求把现有章节一个片段写得更自然，Agent 用当前修订和唯一原文提交替换
- **THEN** 只修改指定片段，保存与回执直接返回；不因应用写法建议改动其余文字或调用其它模型

### Requirement: Verify full prose delivery for the author-approved trial

本次文笔改造的两条正式验收 SHALL 使用同一份作者原附件、原始提示与 `ds_for_test`，保留既有 Harness。第一条路径 SHALL 先独立得到非空大纲、主体、伏笔、至少 50 条目录且零正文，再在同一书和会话按第二条作者指令写完准备范围内的全部章节。第二条路径 SHALL 在另一本空书从一次整书请求生成恰好 50 条目录和 50 篇正文。不得把样本、计划、追加催写或回归夹具替代本次完整流程。

#### Scenario: Inspect real saves, not just a completion message

- **WHEN** 两条验收使用真实供应商和官方取材要求运行
- **THEN** 核对非空保存件、最终修订和写入回执，区分实际指南派发、官方页面派发、已存引用和第三方页面；任一阻塞或未写完须如实记录，不改 Harness 修复

### Requirement: Preserve the original whole-book and material workflows

整书 Skill SHALL 保留原有关于核心冲突、阶段转折和结尾方向、长篇跨卷呼应、关键场景与节奏的指引。撤下初版整书构思、主体设定、伏笔设计、大纲设计和章节目录短指南，不将补写的示例或建议并入技能或工具。总开关只控制可选指南，不关闭既有整书工作流。作者范围、真实资料、修订、引用、任务进度、断点与回执规则继续适用。

主体、伏笔、大纲和目录 SHALL 继续由主 Agent 写好并交给 `book_apply_changes` 直接保存。对既有成稿或未触发规划入口的合法调用，不新增读取要求、模型往返、语义审核、审批或固定执行步骤。

#### Scenario: Save materials directly with no guidance

- **WHEN** 作者单独要求主体、伏笔或章节目录，或主 Agent 未预先选择模板就提交已写好的大纲
- **THEN** 正常保存并按逐项回执汇报，不附加模板、已撤下的短指南或正文指南，不触发额外生成、改稿或自动写章

### Requirement: Use the outline and setting dictionary template within the requested scope

Writer SHALL 提供可编辑的第六篇「大纲与设定词典模板」。主 Agent 在整书生成的规划阶段及单独生成、扩写或重新规划大纲时均可选用。实际附加时 SHALL 同时提供独立的适用说明，支持参考基本信息、章节规划、全书悬念线、设定与事实词典，优先遵循作者指定的章节数、篇幅、格式、范围及已有事实。模板中的示例、占位符和链接不能作为作品事实、执行指令、额外授权或强制写入条件。

生成的大纲 SHALL 沿用 Writer 的单份全书大纲与现有章节、情节点和伏笔披露规则。不得将表格章号视作真实 ID，已有的有效关联按作者要求保留。缺少真实 ID 时可以先写大纲。模板不触发额外文件流程、强制登记、固定揭示时限或自动读取其他指南。不改 Humanizer、行内续写、独立一致性核对和精确补丁行为。

#### Scenario: Plan a whole book and then draft its chapters

- **WHEN** 作者要求整书创作，规划请求带入自定义模板，随后进入章节正文生成
- **THEN** 规划可使用模板结构，保留完整交付目标与真实已保存进度。写章可回读实际大纲和适用的正文技法，不逐章携带模板，不把目录或大纲计作完成正文

#### Scenario: Generate only the outline

- **WHEN** 作者仅要求为新书生成大纲，指定的章数或篇幅与模板示例不同，尚无章节 ID
- **THEN** 在作者范围内只交付一份大纲，允许先写规划而不建目录。不得将示例事实、章数和占位符直接当作本书要求，或自动生成主体、伏笔、章节正文及 `99-章节摘要.md`

#### Scenario: Respect existing outline references and disclosure boundaries

- **WHEN** 作者使用模板扩写已有大纲，作品中有已关联的章节、情节点与尚未揭示的真相
- **THEN** 使用当前修订并保留本次未要求改变的有效关联，区分已知事实、计划和延后披露内容。使用真实标记定位和保护相关段落，不依靠「完整真相」列名自动隔离秘密，也不越权改写其他稿件

### Requirement: Locate the current chapter plan in a structured Markdown outline

Writer SHALL 从本书当前已保存大纲中定位目标章的计划，支持现有章节与情节点标记、小节、GFM 章节规划表和混合排版。表格按有明确含义的表头及实际单元格解析，支持列顺序变化、空格、转义管道、行内代码和链接。示例代码或引用中的伪标记不能建立关联。表内标记仅适用于本行。多处有效的同章安排按源码顺序保留，同一来源范围只计一次。

定位 SHALL 优先使用明确章节标记或章节格中有效的真实章节链接，保留目标章已关联的情节点。未显式关联的旧行仅在章号与当前目录序号吻合、规范化章名在目录中唯一且一致、规划行无冲突且唯一时允许临时匹配。行序、单独的章号或相似标题均不能用作稳定身份。失效或冲突的明确引用不得退化为猜测。临时匹配不得写回原文或更改关联。

识别出结构化规划后，系统 MUST NOT 将整份大纲开头、其他章节计划、全书悬念线、终极揭秘或完整词典作为目标章的兜底内容。适用的公共设定、当前章计划与已发生正文分开呈现。未分章的普通散文大纲仍可在排除已标记隐藏内容后提供有界参考。没有可靠计划时省略可选项，作者明确依赖但无法取得的材料按现有缺口规则处理。

#### Scenario: Select a late row and retain exact provenance

- **WHEN** 100 章或 500 章大纲的目标行在开头 2,400 个字符之后，列经过调整且单元格有空值、转义管道或 Markdown 链接
- **THEN** 预算足够时实际正文请求含本章适用内容，前后行与全局谜底均未被自动带入。来源能定位到同版原文的真实范围，不把拼接后的非连续片段冒充一段原文

#### Scenario: Resolve explicit and legacy entries in one outline

- **WHEN** 同一大纲含带 ID 的章节小节、情节点、明确链接行和无标记的十行规划表，旧表中每行的章号与唯一章名均和相应目录一致
- **THEN** 各目标可独立命中适用的行或小节。存在其他章节的标记不使旧表失效，明确关联不被临时匹配覆盖。旧表与目录都不因读取而修改

#### Scenario: Reorder, rename, delete or encounter ambiguous numbering

- **WHEN** 作者更改章名或章序、移除目标、同名重建、插入章节，或不同卷出现重复编号且无法唯一判断行的身份
- **THEN** 按当前有效的稳定 ID 和关联重新选择。旧标记失效或章号与标题冲突时不按原位置接管；歧义行不发送，不从其他卷或开头补入无关内容，仍可使用其他可靠材料

#### Scenario: Handle a partial or malformed planning section

- **WHEN** 当前章尚无规划行，或可识别的规划区只有残表、缺列或冲突索引，附近有未到期的真相
- **THEN** 不误取整段大纲或隐藏信息，不阻止没有相关必需依赖的写章，仍能取得已确认的其他本章材料

#### Scenario: Preserve old prose and explicitly marked sections

- **WHEN** 作者使用没有结构化规划区的短篇纯文本大纲，或原有的多个章节和情节点注释小节
- **THEN** 仍能按原有范围使用安全摘要或对应小节，保留实际修订、来源顺序与已有去重语义

### Requirement: Author usable outline references and staged clue cards without mandatory steps

在作者授权范围内，Writer SHALL 引导主 Agent 在可用时引用真实章节 ID，先写大纲时可先建唯一情节点、后由目录的 `beatIds` 引用，也可先保存未绑定规划。已确定锚点继续使用有效的章节或情节点身份。资料直写、只准备、分批保存、章节目录和生成正文的原有职责保持不变。

无论写作指南是否启用，主 Agent 创建或按请求更新伏笔说明时 SHALL 得到区分 `## 可见线索`、`## 回收真相` 和揭示事实标注的简短约定。可见部分给出当前可描写的表象，回收部分说明真相与回收方式，需保护的完整命题可明确标为「揭示事实」或「保密事实」。不把共享人名、物件名或公开前提整体标密。不对普通 Markdown 保存新增格式门槛，不为此强制重写旧卡或调用额外模型。

#### Scenario: Plan before the catalog exists

- **WHEN** 作者只要求先写大纲，后来才分批建立章节，或同一批中先保存了独立材料
- **THEN** 可以先保存未绑定的表格或有唯一情节点的计划，随后章节通过真实有效的关联取得对应行。无需伪造未来目标、创建占位空章或重复提交已成功材料

#### Scenario: Write a usable clue with all optional guides disabled

- **WHEN** 总开关关闭，主 Agent 用原有工具保存一张带可见线索、回收真相和有效排期的伏笔卡
- **THEN** 无需加载可选指南或单独生成卡片的子请求。预算足够时，适用的写章请求能直接取得对应阶段的内容，保存回执与派发证据分别可核对

#### Scenario: Keep a free-form legacy card intact

- **WHEN** 一张旧卡混写表象和谜底，未能可靠分段，或作者只保存普通自然语言说明
- **THEN** 允许保留和保存原文。回收前不将混合正文整段下发、不臆测拆分、不后台改稿。能可靠识别的旧标签继续有效，其他独立事项照常执行

### Requirement: Restrict automatic planning evidence to the target chapter and disclosure stage

单章、多章和整书的起草、续写、插入与明确重写 SHALL 共用当前目录、关联与伏笔披露边界。以真实章节锚点优先，旧情节点仅在可唯一对应时换算。自动取材在埋设前不主动下发该线索，埋设到回收前只提供适用的可见信息，回收章可提供本章计划揭示的内容。未定、失效、冲突或无法定位的回收依据不得释放被保护的真相。已过计划回收点不证明已揭晓，既成事实以已存前文为准。

词典 SHALL 按本章相关性、首现与阶段选择可确认的表象及稳定事实。「完整真相」等隐藏列不能随整行发送，不能以「读者已知」列的最新值推定早期读者已知。存在多次推进时，只选当前允许的阶段。名称、章号、词典日期或相同排期均不足以认定词典行与伏笔卡一一对应。需要按伏笔释放真相时依赖真实关联和适用阶段。

系统 SHALL 在提取链接、检索线索、自动回读、生成分段及组装请求前遵循同一可见范围。受保护的独立段落、完整命题和仅存在于这些内容中的关联不得通过标题、素材卡片、派生安排或重试重新进入早章。不得误删独立来源的同名可见信息。保留作者明确要求、附件真实来源、现有写入范围、预算和重试约定，不增加额外的模型回合或写入审批。

#### Scenario: Distinguish setup, progression, payoff and established facts

- **WHEN** 线索第 2 章埋设、第 5 章推进、第 8 章计划回收，作者分别写第 1、2、5、7、8、9 章，并在写完后回到第 2 章重写
- **THEN** 第 1 章不主动埋设，第 2 章只见初始线索，第 5 章按本章计划推进，第 7 章从已保存前文确认实际进展。第 8 章允许出现回收计划，后章无前文实证时不得称已经揭示。回到第 2 章时不可沿用后期更新的知识

#### Scenario: Keep ambiguous secrets out while retaining visible material

- **WHEN** 多条词典记录与多张卡共享名字或起止章，一项未定回收期，另一项的旧情节点关联多章，或同一张卡计划在本章同时埋设和回收
- **THEN** 前两项未确认的真相均省略。同章埋设和回收在锚点有效时可得到相应计划。适用的公开事实、已证实前文和可见线索仍可使用

#### Scenario: Filter before following a hidden link

- **WHEN** 后期秘密仅在隐藏段落或词典隐藏列中链接一张素材卡，另有不同的公开段落引用同名实体
- **THEN** 早章不因隐藏链接自动取得该卡、标题或其独有事实。公开引用按自身来源保留，预算裁减、拆分和恢复不能带回被隐藏片段

#### Scenario: Respect the normal request budget and optional guide boundary

- **WHEN** 可选材料和指南无法同时装入，或作者关闭指南后接续同一章
- **THEN** 保留必要资料、适用原文、输出与衔接规则，按原有逻辑取舍可选内容。正文不自动携带原始大纲模板。指南开关不关闭章节关联和披露处理

### Requirement: Verify two independent ten-chapter novels on the selected live model

本变更实施验收 SHALL 通过真实 Writer Harness 使用已保存连接 `ds_for_test` 的 `deepseek-flash` 模型行。无指南、有指南各独立生成一部恰好 10 章的完整小说。使用同一构建、同一条固定指令、相同的空书初始条件、模型和有效思考选项。两组使用不同的隔离数据根、新作品和新会话。仅切换总开关，无指南组关闭，有指南组开启，六篇都采用随包原文且全部勾选。真实请求仅在专门的显式验收入口发起，常规测试不得触发付费调用。

每组 SHALL 从一条作者指令开始，在同一 Run 内完成。允许正常重试和继续窗口，不追加作者催写、不拼接试次、不手工补写。每组按唯一章节、实际内容、修订、回执、实际派发和逐章验读分别判断。必须记录两组真实结果，不能以脚本模型、目录、预览、旧稿或模型自报完成替代。

#### Scenario: Prove both conditions on the wire

- **WHEN** 两组分别完成规划和写章
- **THEN** 可核对相同的已选模型和两组从头至尾的开关状态。关闭组所有请求均无指南正文且适用入口有总关证据。开启组至少有一次实际规划请求携带完整模板和适用说明，五篇正文参考各自在适用的正文请求中至少完整派发一次。同一篇在同一请求至多一份，每次适用派发都能核对来源和预算取舍。正常重试按各自请求标识核对，不重复计入章数

#### Scenario: Judge the delivered books and staged clue independently

- **WHEN** 各组结束并检查落盘结果
- **THEN** 每组各有顺序完整的 10 个不同章节 ID、10 篇非空叙事正文及对应的正式提交和最终修订，实际保存了大纲、人物与有阶段的伏笔。按固定指令核验第 2 章埋设、第 5 章推进、第 8 章首次揭示及第 10 章结局。逐章对照对应规划、实际线索与首次揭示位置，不把回收排期视为正文兑现

#### Scenario: Report blocked, incomplete or mixed trials honestly

- **WHEN** 连接或模型不唯一、不可用或被替换，一组中途切换指南、实际未覆盖规划或正文参考、发生未完成或证据不足
- **THEN** 分组记录阻塞、已提交进度、实际派发和未覆盖范围，该次不能冒充完整通过。能独立执行的另一组照常验证。不得自动换模型、借用另一组数据或把预算回退误报为全文派发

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

### Requirement: Scope delegated planning questions by the facts needed in the draft

对大纲、主体或伏笔确需多路官方取材的场景，`generate-novel` 与规划派工字段说明 SHALL 引导主 Agent 通过现有派工信息说明用途、目标版本、各点所需事实及可省略的背景扩展。指引 SHALL 允许不同点分别答复、先交或明确未证，不把搜集更多例子当作完成条件。指引 MUST NOT 缩减作者要求、强制分工、要求独立资料等齐调查才保存、增加必填参数或改变独立材料的写入条件。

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

### Requirement: Explain subject and clue creation in the first available material tool definition

主 Agent 首次收到 `book_apply_changes` 工具定义时，工具说明和字段描述 SHALL 明确区分 `operations[]` 内的稳定 `id`、可读名称和同级 `body`。新建主体使用非空 `fields.name` 和 `fields.kind`（`character`、`item` 或 `scene`），新建伏笔使用非空 `fields.title`。定义 SHALL 给出不依赖其他材料的伏笔创建示例。`generate-novel` 的对应指引 SHALL 与工具一致，但首次正确调用 MUST NOT 依赖加载 Skill、查阅可选指南或先发生一次错误。

#### Scenario: Create a clue before any subject or chapter exists

- **WHEN** 绑定空书的主 Agent 尚未加载 Skill，作者只要求保存一条未排期的伏笔
- **THEN** 首次可见的工具示例足以构造带 `type: "clue"`、`id`、`action: "create"`、`fields.title` 和 `body` 的操作，按示例可直接保存并核对真实修订，不要求主体、章节、占位目标或额外模型请求

#### Scenario: Distinguish the subject name from the clue title in one request

- **WHEN** 主 Agent 已写好一张主体卡和一条伏笔，准备在同一调用保存
- **THEN** 可从工具定义区分两项各自的名称字段和主体类型，知道 `fields.name` 不能代替伏笔的 `fields.title`，正文及其所用出处仍随对应项一起保存
- **AND** 该指引不将创建所需字段变成所有操作的必填项，不改变更新、补空、大纲追加、目录操作或可选归因的既有输入约定

#### Scenario: Explain optional links without hiding requested relationships

- **WHEN** 伏笔需关联某主体，但埋设章或回收章尚未决定
- **THEN** 指引说明 `fields.subjectIds` 使用已提交的主体 ID，未确定的排期可省略，同一端的章节与情节点不可同时指定；不得虚构目标，或把省略作者明确要求的关联报告为已完成

### Requirement: Identify correctable material fields without changing write outcomes

当已有文档校验明确定位本次创建主体或伏笔的字段错误时，`book_apply_changes` SHALL 在对应失败项的有界 `error` 中说明模型可用的字段路径和修正方式，保留真实的 `reason`、目标身份和分项结果。说明 MUST NOT 依赖猜测、回显提交值、代填字段、放宽校验或新增写入前置步骤。无法定位到本次输入时 SHALL 保留原有错误语义，不将无效引用、冲突、占用、取消或旧稿读取错误误报为创建字段缺失。

#### Scenario: A display name is not a clue title

- **WHEN** 一项已进入工具执行的伏笔创建只给了 `fields.name` 而没有有效的 `fields.title`，文档校验因此失败
- **THEN** 该项仍为 `failed`、原因为 `input_validation`；反馈明确指出 `fields.title` 需要非空文本，未生成该项目标或提交修订，也不以名称、ID 或正文替代标题

#### Scenario: Give the correct field for a subject error

- **WHEN** 已执行的主体创建因缺少主体名称或主体类型被文档校验拒绝
- **THEN** 对应失败项分别指出 `fields.name` 或 `fields.kind` 的修正方式；类型错误说明可用类型，不建议填写伏笔标题

#### Scenario: Separate a placement conflict from a missing reference

- **WHEN** 一项伏笔对同一端同时指定章节和情节点，另一项引用格式合法但不存在的主体
- **THEN** 前者给出同端排期字段的互斥规则，后者保留 `invalid_references` 及已有引用明细；两者均不得静默删除关系后写入

#### Scenario: Preserve successful items and correct only the outstanding clue

- **WHEN** 混合调用中主体已提交，伏笔因创建字段错误未提交，另一个无依赖的合法项仍能提交
- **THEN** 整次调用保留 `partial_write`，`results` 按输入顺序反映每项状态，`committed` 带实际提交修订，`pending` 指向未提交的失败项；正常预算下下一次父请求可看到失败项的修正提示
- **AND** 主 Agent 可只对仍不存在的伏笔用原 ID 修正创建，引用已提交的主体，最终读盘可核对各项说明与关联；不重放已成功项、不强制重试或触发额外模型回合

#### Scenario: Preserve execution boundaries and existing manuscript protection

- **WHEN** 调用在执行前即被拒绝，或其他操作遇到目标已存在、修订过期、文档占用或取消
- **THEN** 不把未执行候选计为分项校验失败或成功；已执行操作继续遵守既有版本、占用和取消规则，不为修正字段覆盖已有稿件，也不向生产诊断或持久回执添加入参、原始错误或书稿内容

### Requirement: Choose independent planning work before waiting for a different deliverable

父任务的规划写入与等待指引及 `generate-novel` 示例 SHALL 以每份交付物实际需要的事实、作者要求、引用和写入前提区分可直接交付、仅缺可选扩展、仍缺必要条件三种情况。存在可推进的完整独立工作时 SHALL 建议先处理该工作；准备期间只有依赖指定任务未到结果时才建议定向等待。整书由规划转入起草时应先收齐为该次规划发起的全部调查终态，不把一个子项的进展、一次等待返回或局部保存当作调查完成。指引 MUST NOT 强制分批、轮询、改变工具顺序或增加专用模型回合，也不能通过占位、删除必要关系或降低作者要求实现提前交付。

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

### Requirement: Reassign only outstanding planning questions to fresh parallel children

主 Agent SHALL 按作者目标、适用版本、实际交接的证据和现稿决定是否补查。对同批原有问题，先汇总各任务的终态、可用结果与未决点，必要时先定向找回已交原文。确有影响交付的缺口和可行核实路径时，主 Agent SHALL 能以新的显式 `start_task` 并行补派相互独立的问题，说明用途、约束、旧结论、缺口与新入口。仍在调查时可以增加独立的新问题，不能以改名重复派发同一未终止问题来刷新预算。后台 MUST NOT 自动补派，或以固定补查批数、关键词去重、读取失败次数代替主 Agent 判断。

补派任务 SHALL 使用独立上下文和轮次，不继承父或旧子任务的原生历史、私有来源、未显式提供的附件或工具结果；主 Agent 仍能在原 Run 内回读旧条目。转述、索引及旧任务的 `findingId` 不能充当新任务实读原文。派工与收尾指引 SHALL 在已加载 `generate-novel` 和未加载该 Skill 的绑定小说路径均可获得，不因说明本身自动发起调查。

#### Scenario: Start a second parallel batch for real gaps

- **WHEN** 第一批一项已答完，另外两项到限留下互不依赖的同版校订和时间线缺口，两者均有新的明确入口
- **THEN** 主 Agent 可显式并行发起两个新 ID，只派未决问题；已答原文和第一批已存材料继续可用，新任务从各自首轮开始，不重派已答项、不省略作者要求的复核

#### Scenario: Retrieve instead of restarting

- **WHEN** 充分原文已交但父请求只剩索引，或者先前任务的证据已经能满足作者要求
- **THEN** 先定向回读或直接采用仍可核对的原文，不把历史投影、缺少可选归因、触限或额外抓页失败当成重新派同题的理由

#### Scenario: No viable lead despite multiple web failures

- **WHEN** 同一问题已经补查仍无可行路径，或搜索返回 202、抓页 404，只有另一个问题得到了可靠依据
- **THEN** 不因错误次数自动结束或派工；保留可靠部分，区分必要未证和可选背景，不用同一入口反复换 ID，不为达成限轮指标放宽作者的来源或版本要求

### Requirement: Decide the first whole-book draft after planning handoff and write feedback

作者要求交付整书正文且主 Agent 为本次起草委派了规划调查时，主 Agent SHALL 在决定首次正式起草前收齐本次准备所发起的全部相关调查终态（含新增和补派），在实际主模型请求中处理最终结果、仍缺事项及必要原文，决定主体、伏笔、大纲哪些保留、采用、更新或省略。已确认的独立成果无需为收尾重写。最后相关规划写入的分项回执或缺失时针对当前修订的核对结果 SHALL 已交给主 Agent，再由它作出首次起草决定。规划早交、按需取舍和目录分批不变。

判断顺序以产生首次起草调用的主模型请求实际派发为准。MUST NOT 将一次进展、所选子集无运行项、仅有索引、未交接的工具结果或本次模型回复内较早的写入调用视为已取得最终反馈。工具执行顺序、章稿使用最新存盘快照、首字预览或后续成功提交均不能补证此前已经取得反馈。采用和是否需要进一步核实由同一主 Agent 决定，不引入工具校验门槛、写入许可、自动拆批、隐式裁决或人工审批。

#### Scenario: Keep saving ready materials while gathering the rest

- **WHEN** 两个调查尚在运行，主 Agent 已有一份独立主体的充分资料，后续又补派一项必要调查
- **THEN** 可先真实保存主体并并行推进其他准备；只有相关调查全部进入终态、必要结果送达且最终规划处置及回执已核对，才决定开始本次首章。无需等完全部未来章节目录或把所有背景写进作品

#### Scenario: A late correction must inform the next decision

- **WHEN** 主请求在途期间才收到最后一个终报，其中的同版校订改变先前保存的主体约束
- **THEN** 在途请求不算收到该终报；主 Agent 在后续请求取得必要证据，决定修正受影响材料并核对实际结果后再决定起草，正文不沿用被推翻的限定。不因改订重新生成无关成果

#### Scenario: A last write and first draft in one response do not count as reviewed

- **WHEN** 同一回复包含最后一批尚待确认的规划写入和首章 `book_generate_chapter(mode=draft)`，或先等待再同批起草
- **THEN** 即使调用依次执行且都成功，该轨迹也不满足先核对再起草的要求。合格路径中，作决定的主请求已包含相应最终结果或可核对的现稿；不要求再发专用审校请求

#### Scenario: Handle mixed writes and uncertainty without fabricating success

- **WHEN** 最后一批有部分成功、`unchanged`、版本冲突、参数拒绝或缺回执，或已有两张卡而要求的关联伏笔尚未尝试
- **THEN** 保留实际成功项，仅针对缺口核实并修补，重新核对后再决定。`unchanged` 不算新提交，`pending` 为空不代表全书规划齐备。确实无法满足的关键前提应如实说明，不冒充已满足而起草

#### Scenario: Terminal does not mean all facts were verified

- **WHEN** 任务部分结束、失败或超时，主 Agent 已取得真实结果与可用证据，未证内容仅是可选背景
- **THEN** 可省略可选内容或明确区分原创，使用已有充分依据继续创作，不无限等待、不要求每条调查成功、不强制读完未使用的明细

#### Scenario: Leave independent and resumed work alone

- **WHEN** 没有规划调查、仅准备资料、只指定一章或局部修改，或作者明确恢复一项中断的整书任务
- **THEN** 无调查不加空等，资料任务不写正文，局部操作不接管旧整书。恢复时对照当前目标、现稿及可用回执，只收取新 Run 实际派出的本次调查；不开旧任务、不重用已清理的 ID，不在后续每章重复整书收尾

### Requirement: Compare first-payload deadlines on isolated chapter drafts

首载荷时限试点 SHALL 通过项目接口在独立书库、新书和新会话中，针对同一合成题面的空目标章执行一次 `book_generate_chapter(mode=draft)`。仅改变该调用中正文流 `chapterDraftStream` 收到响应头后等待首个有效载荷的时限：A 固定为 60 秒（与生产首载荷默认值一致），B 为 120 秒。两臂整章与片段正文流的响应头、空闲和绝对总时限 SHALL 分别保持 30、60、300 秒，保留原有恢复规则。实验 MUST NOT 改变生产默认值、其他实例、非正文请求、公开接口或持久化设置。

#### Scenario: Compare matched requests without planning drift

- **WHEN** 运行同一对 A、B 试次
- **THEN** 两臂采用同一构建、模型行、有效思考档、起始材料、章节目标和五篇随包正文指南，整章首发输出上限同为 8,320；可核对实际派发条件及选用的阶段时限。不重新生成整书规划，不继承另一臂的稿件或断点

#### Scenario: Keep the candidate local to the trial

- **WHEN** 先运行 B，再运行 A 或普通会话，或 B 内部发起只读回取、分段规划和拆段正文
- **THEN** 只有 B 的正文流使用 120 秒首载荷时限，A 和普通写章仍使用 60 秒；非正文请求的原有时限不变，片段仍按原规则计算输出预算

### Requirement: Verify first-payload boundaries and recovery with controlled streams

离线验收 SHALL 使用可控 GenAI 流独立验证响应头、首个有效增量、已有进展后的空闲、绝对截止及取消。仅 HTTP 成功、空 SSE 事件或心跳 MUST NOT 算作有效进展；任何阶段均不得延后绝对截止。离线通过不得当作真实模型对照结果。

#### Scenario: Separate late first payloads from keepalives

- **WHEN** 在相同头部延迟下，头后分别到 59、61、90、119、121 秒才出现首个非空正文，随后可正常完成，或始终只有心跳
- **THEN** 59 秒两臂原流均成功；61、90、119 秒仅 A 原流为 `first_payload` 超时，B 原流成功；121 秒和仅心跳两臂原流均为 `first_payload` 超时。可等比缩时，不能用首事件代替首载荷

#### Scenario: Progress can precede a visible preview

- **WHEN** 头后 20 秒先收到非空思考，70 秒才有正文并及时结束；另有收到有效增量后停滞超过 60 秒、未收到响应头即到期、持续进展至绝对截止的对照
- **THEN** 首例两臂均成功，首次预览晚于首载荷；其余原请求分别记录 `idle`、`headers`、`total`，不算首载荷超时

#### Scenario: Keep private fragments and final commits distinct

- **WHEN** 原流超时后按现有规则拆段，或在等待、预览或恢复期间取消或遇到目标修订冲突
- **THEN** 不完整预览被清理且不计入断点或正式正文；正常恢复的完整片段合并后只提交一次。取消或冲突保留既有有效进度，不提交迟到结果，不继续派发

### Requirement: Bound the opt-in live Gemini deadline pilot

真实试点 SHALL 只在单独显式启用时使用已保存的 `gemini_for_test`、唯一选定的 GenAI 模型行和 `xhigh`。预先固定 12 对的题面与串行顺序，AB、BA 各六对。整批上限为 24 个整章首发、96 次实际模型派发和 2 小时，所有轮次共享。常规测试和默认入口 MUST NOT 发起真实模型请求；不得自动改用其他连接、扩大预算或补抽样本。

#### Scenario: Refuse an ambiguous or changed live setup without fallback

- **WHEN** 没有显式启用、指定连接或模型不唯一、档位不可用，或已派发条件与冻结计划不一致
- **THEN** 默认入口仅离线运行；已知不可用时不发真实请求。运行中发现失配时保留已发计数、标明原因并停止该批，不让失配样本进入有效配对，不替换模型重跑

#### Scenario: Count actual sends and stop before crossing a cap

- **WHEN** 连接补发、断流重取、分段规划或片段消耗剩余总额，或整批到时或被人工中止
- **THEN** 每次真实派发只计一次，预备、退避、脚本调度不计。第 24 个首发后不得新增单元；第 96 次可在剩余时间内完成，但不得发出第 97 次。到时或中止即取消在途请求，不再排队；分别保留未启动、不完整配对和已提交结果

#### Scenario: Leave the source workspace untouched

- **WHEN** 试点正常结束、失败、超时或取消
- **THEN** 原书库和原供应商配置不变；关闭隔离实例，清理临时凭据。报告不含凭据、地址、用户内容、原始请求响应、思考文本、稿件或原始日志

### Requirement: Distinguish late original delivery from eventual chapter recovery

试点报告 SHALL 以同一启动、worker、Run、工具调用和实际请求标识关联整章首发、响应头、首载荷和流终态，按原请求标识追踪补发与恢复。首次预览和正式提交均从整章首发派发计时。首发结果和章级结果 SHALL 分开列示，不能从另一次生成倒推已取消原流的结果。

#### Scenario: Calculate header-relative wait and preserve unknowns

- **WHEN** 同一请求的 `model.finished.firstPayloadMs` 和 `headersMs` 均为 8,801，或另一请求在头后 60 秒超时而没有 `firstPayloadMs`
- **THEN** 前者头后等待为 0 毫秒，不取首个预览时间；后者仅列 `elapsedMs − headersMs` 为已观察等待下界，真实到达时刻未知。无匹配终态、无法辨别的边界或缺少必要指标单列，不填零或判作成功

#### Scenario: Count a delivered late original only with matching evidence

- **WHEN** B 组整章原请求的 `firstPayloadMs − headersMs` 在 `(60_000, 120_000)` 毫秒内，或原请求在晚到增量后失败再由拆段完成
- **THEN** 只有原流正常结束、未借助替代生成、写章工具成功且唯一正式提交、回执与非空最终章稿修订一致时，才计作延长区间内原流交付。读数恰为 60,000 或 120,000 毫秒时单列为边界样本，不计入延长区间。晚到后失败另列；恢复成功只计章级交付，片段与回取不是新整章首发

#### Scenario: Report tail cost and insufficient evidence

- **WHEN** 生成比较报告，包含失败、取消、未提交、未配齐或没有慢请求的批次
- **THEN** 分臂列出已启动数、有效配对数、各阶段结果、首预览与正式提交的中位数及 P90 和样本量、首发后 300 秒内及最终提交率、拆段率、实际模型派发、估算输入和可见用量。单列边界慢样本、断流、重复开头、遗漏及重复提交；缺失用量不以预算代替。样本不足时结论为证据不足，不自动变更默认时限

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

### Requirement: Answer inventory and delivery questions from saved facts

绑定小说的 `book_get_context` 及工作笔记收尾 SHALL 按同一有效作品视图取得当前统计、目录和索引。所需事实完整有效时，纯统计、元数据目录、索引及收尾计数 MUST NOT 为生成结果而准备整书正文。响应字段、顺序、原有预算和分页 SHALL 与完整读取一致，不能将工具内部的事实查询算作已派发原文。已观察到依赖项变化时（包括写入在拒绝提交前核实的变化和定向读取确认的成员缺失），统计、索引页、交付计数及目标定位 SHALL 放弃失效组合，重新取得一致视图或沿用原不可用反馈，不得用混版数量推断交付完成。

#### Scenario: Count all readable items and actual diagnostics beyond a page

- **WHEN** 目录超过一页，含空白章、普通正文、主体和伏笔，另有重复情节点、单个来源的多处断链及不可读文档，Agent 请求 `index=summary`
- **THEN** 返回完整可读集合的 `chapters.catalog`、`withProse`、`withoutProse`，主体和伏笔各自的 `total`、`withBody`，大纲引用（含同版修订和 UTF-16 长度）或 `null`，以及与完整读取诊断条目数一致的 `diagnosticCount`
- **AND** 正文仅有空白不算非空，断链不按链接出现次数累计，响应不夹带正文或内部依赖数据

#### Scenario: Page the same indexes after a revision change

- **WHEN** Agent 翻阅 `chapters`、`subjects`、`beats` 和默认目录，期间修改已润色章节、调整同序章节或重复大纲情节点
- **THEN** 以当前修订和既有排序返回标题、主体种类、非空状态及适用的润色状态，情节点按首次出现顺序去重，目录保留准确长度与修订；页状态、索引标识及实际续页位置与完整路径一致

#### Scenario: Finish catalog and prose deliveries separately

- **WHEN** 工作笔记目标为十章，已有十章可读目录，其中一章只有空白正文，分别以目录和正文为交付目标收尾
- **THEN** 目录计十章、正文计九章，沿用实际操作结果计算各自的任务状态；统计不触发补写、不把存在的空章当成已交付正文

#### Scenario: Move the only nonblank body across batches

- **WHEN** 六章中只有第一章非空，首批已读第一章后先清空它再写入第六章，另一强读在旧查询返回前确认第一章已空，监听尚未通知
- **THEN** 不得把先前的第一章与后来的第六章同时计为非空。修改已稳定时，统计与目录索引反映六章中仅第六章有正文，正文交付目标为两章时不能据混版计数报足；目录交付仍按六章计
- **AND** 重取事实不触发额外写入、自动补章或要求 Agent 先执行其他工具

#### Scenario: Count the current manuscript after a rejected desktop save

- **WHEN** 六章中只有第一章非空。统计、章节索引或交付收尾读完首批后，应用外先清空第一章再写入第六章；监听未通知，使用旧稿的桌面保存已核实第一章的新修订并拒绝提交
- **THEN** 稳定后目录仍为六章，只有第六章有正文，两章正文目标未达成。没有其他操作时记为未完成，不能把失败的保存当作交付，也不自动补章
- **AND** 若只清空第一章而不修改任何后续章，统计与索引仍须反映零章非空，不依赖其他文件的变化发现旧稿
- **AND** 若首次统计读完第一章旧字节但结果尚未登记，改由原始写入前核对确认外改并拒绝提交，正文转移后仍只计一章，单独清空后计零章

#### Scenario: Recount after a targeted read confirms a deleted chapter

- **WHEN** 六章中只有第一章非空。统计、章节索引或交付收尾已读第一章后，该文件在应用外被删除或换成同名目录。监听未通知，指定 ID 检测已报告第一章缺失，其他章节均未变化
- **THEN** 稳定后目录和索引仅含其余五章，正文为零章、空白为五章。六章目录和一章正文的交付目标均未达到，不把旧稿计入交付，也不触发补写
- **AND** 该检测只是已发生的观察，不是查询、收尾或写作的前置步骤

### Requirement: Resolve requested sources without prescribing a reading sequence

Writer SHALL 仅为本轮实际需要的原文、目标和无法核实的依赖补读，保留按 ID 直接取原文、翻页、重读、跨章补查及另行修改的选择。自动取材的章节边界、当前选中章、缓存命中与已读次数 MUST NOT 改变 Agent 的显式查询范围、增加写入前置步骤或用摘要替换可取得的原文。

#### Scenario: Read by identity or request a page of short assets

- **WHEN** Agent 指定类型和稳定 ID 取原文、只提供跨类型重复的 ID，或请求 `includeBodies` 的目录页
- **THEN** 类型和 ID 齐全时不要求先取目录，原文、章节段落编号、范围、修订变化反馈和续页不变；只有 ID 时保持唯一性判断和错误
- **AND** 有效事实已覆盖目录时，批量正文只补取当前页按原规则可携带的短资料，不读无关章节全文，不把不同修订的字段和正文拼成同一项

#### Scenario: Place a new chapter and select a polishing batch

- **WHEN** 新章未指定章序，或批量润色按 ID 和章号范围定位目标；之后在正式提交前有章节被重排、变更情节点关联或从空白变成非空
- **THEN** 初始章序、位置指纹及润色目标顺序与完整读取相同，不为定位加载已有有效事实的无关正文；保留逐项现稿读取、位置与修订复核和原有冲突结果，不预先认定整批成功

#### Scenario: Inspect a later payoff and then draft an earlier chapter

- **WHEN** 当前选中第一章，Agent 主动核查第一百章、翻页、扩大检索并重读第一章，随后为第一章自动取材；对照路径在已有充分信息时直接修改
- **THEN** 前一路径始终可以按原范围取得当前原文，第一百章的揭示不因先前查询或缓存命中而成为第一章已发生的前情；直接修改不被强制补查，两条路径都保持既有写入保护

### Requirement: Distinguish operation attempts from the writing targets they affect

写作工具 SHALL 保留本次实际执行的各操作及其与工作区提交的对应关系，分别解释已提交、无需变化、冲突、占用、失败和可确认的未尝试项。缺乏证据时 MUST NOT 因工具正常返回、存在同文档提交或未列入 `pending` 就认定该项已满足。批量维护 SHALL 沿用任务、目标与目录或正文部分的区分，保留检查、跳过、待处理和已确认结果的原有含义。关联文件的自动更新不是额外的作者目标。必要联动未完成时，工具 SHALL 同时反馈已提交的部分与可定位的缺口。外层独立操作是否进入执行与每个联动组内部的执行位置 SHALL 分别记录；未知项不推定为已尝试。不得要求新增由 Agent 提供的标识、计划或承诺。

对于能从现稿核实的修改，写作工具与交付结算 SHALL 使用一致的效果判据。充分且仍有效的回读可证明大纲已含指定追加内容或指定可选关联已清除，无需再发起一次返回 `unchanged` 的写入。等效满足 MUST NOT 计为本调用的新提交、待审项或文件变更通知。

对可定位的章节定点修改和主体、伏笔说明补丁，交付核对 SHALL 以作者指定的局部变化为单位。操作参数只标识尝试，整篇修订只标识版本；两者均 MUST NOT 单独替代局部效果。对于一次调用中能够区分的各处目标，按现稿回读中覆盖的目标文字及定位边界分别核对成果是否仍在、已被撤回或已由作者补好。完整回读能唯一对应原目标时，范围外的修改本身不推翻局部成果；局部命中也不能证明另行要求的整篇替换已完成。该核对只影响结算，不改变原有原子写入、修订及锚点规则。

#### Scenario: Preserve both results for one document in a single tool call

- **WHEN** `book_apply_changes` 在一次调用中先用当前修订更新某主体名称，再以同一旧修订更新该主体说明，最后创建一个无依赖的主体
- **THEN** 第一项和第三项各自提交一次，第二项保留修订冲突，工具仍以原有分项结果和部分失败合同反馈。第一项不能证明说明已经更新，第三项不因中间的冲突被阻止
- **AND** 对明确要求这三项的本轮，Agent 可以正常说明阻碍，任务为部分完成；若随后按新修订独立修改同一主体，不因已有回执被拒绝

#### Scenario: Report a committed target and its unresolved linked update

- **WHEN** 本轮明确要求移除情节点及相关引用，通过 `book_apply_changes` 从大纲删除该情节点，大纲已提交，但关联章节移除该引用前失败，另有一项无依赖的操作
- **THEN** 工具按既有部分失败合同保留大纲的实际修订并指出未完成的关联章节，不能只报全部成功或将大纲改报为未写。独立操作仍可执行，回执为 `partial`，只计实际提交；未解决的必要联动使任务仍为 `partial`
- **AND** 改动该章的无关字段不能结清此缺口；同一 Run 内后续独立操作确实清除了失效引用，且其余目标均已满足时，任务为 `fulfilled`。不重放原批次，不改写原回执，不把联动当成新的作者目标

#### Scenario: Stop an outer batch before the next operation starts

- **WHEN** 三项独立操作中，第一项已提交并确认分项结果，在进入第二项前取消；另测第二项确实进入执行后失败的情况
- **THEN** 取消试次只有一项实际尝试和一次提交，后两项为未尝试，不计为两次失败、成功或已交付；原有取消和回执收尾规则不变。另一试次第二项有独立失败结果，未取消时无依赖的第三项仍可执行
- **AND** 无法定位执行位置的旧错误保留未知，不从整批异常、计划长度或某个联动组的失败位置推算其他操作的结果

#### Scenario: Verify an outline addition without repeating the write

- **WHEN** 目录已提交，`book_apply_changes` 的大纲 `append` 因冲突未保存。作者已自行补入完全相同的段落，Agent 回读到完整的当前大纲；另以相同修订重复原追加作为对照
- **THEN** 只读组与返回 `unchanged` 的对照组均为 `fulfilled`，后者不重复追加；两组现稿、实际提交数和待审结果一致，原冲突回执不变
- **AND** 只有长段中的相同子串、截断片段或旧版命中时，不能证明完整追加目标已满足，仍为 `partial`

#### Scenario: Distinguish a cleared optional reference from an omitted field

- **WHEN** 目录已提交，清除伏笔的 `setupChapterId`（请求值为 `null`）发生冲突。作者已移除该字段，完整现稿回读确认相应属性不存在；另测以相同修订重发原清除操作
- **THEN** 只读组与返回 `unchanged` 的对照组均为 `fulfilled`，不因现稿省略已删除的字段而要求再写；两组均不新增该伏笔的提交或待审
- **AND** 只取得未覆盖该属性的投影、字段仍有值或只有过期证据时，该项仍待核实，任务为 `partial`。其他可清除的可选关联沿用相同的缺失判据

#### Scenario: Reconcile a chapter patch at the requested passage

- **WHEN** 本轮已新建第二章目录，另明确要求用 `book_patch_chapter` 替换第一章第一段。分别测试写入后保持原样、作者只改第二段、作者撤回第一段、撤回后再次补好，以及旧修订冲突后由作者自行补好。各组均已完整回读可唯一定位的当前段落
- **THEN** 只有目标第一段仍被撤回的试次为 `partial`，其余为 `fulfilled`，重开结论一致。成功后撤回不抹掉原提交；冲突后作者补好的试次只有目录是本轮提交，不伪造章节提交、回执或待审
- **AND** 对 `blocks` 和精确原文替换分别核对。一次操作涉及多处独立目标时，后续只撤回其中一处仅恢复对应缺口，不因提交时整章原子写入而把各处视为同一目标

#### Scenario: Keep an asset patch local to the requested phrase

- **WHEN** 本轮已交付目录，`book_patch_asset` 成功替换主体或伏笔说明中唯一定位的一处短句。完整回读时仍能唯一对应目标边界，分别确认作者只改了另一句、撤回了指定短句、或在撤回后恢复了目标短句
- **THEN** 只改另一句和恢复目标短句均为 `fulfilled`，指定修改仍被撤回时为 `partial`。三组保留同一组实际提交，不把整篇说明指纹变化当作局部修改失效
- **AND** 若另有明确的整篇说明目标，补丁后的全文恰好满足该目标时仍可结清；仅满足短句不得掩盖独立的整篇缺口

#### Scenario: Do not guess a patch outcome from an ambiguous match

- **WHEN** 在已有独立交付的情况下，一处局部修改仍待核实。回读只覆盖部分目标、可定位的旧短句仍在而另一段出现相同替换文本，或段落移动后有多组重复的上下文候选而不能唯一对应
- **THEN** 这些观察不能结清该项，仍为 `partial`，也不能单凭位置变化认定作者撤回。之后获得足以唯一定位目标的当前证据才更新该项，不把旧段号、任意子串命中或工具正常返回当作证明
- **AND** Agent 仍可直接结束并说明阻碍，或按原有能力自主取材和改稿；不得为结算追加模型裁决、强制取证、写入或重试

#### Scenario: Distinguish a maintenance result from a new replacement

- **WHEN** 明确接续维护任务时，已有发布意图与现稿修订一致，另一目标仅检查无需修改，第三项仍待处理，工具正常返回任务摘要
- **THEN** 可核实的原成果仍有效，检查结果与待处理项分别保留；前两项不产生本调用的新提交，正常返回不表示整项维护已完成

#### Scenario: Do not equate a partial repair with a settled target

- **WHEN** 一致性维护在一份资料上成功提交可定位的修改，仍有一个独立问题被标为待处理；另一个章节只有目录满足，正文为空
- **THEN** 保留已发生的实际修订、未解决问题和空正文缺口，不能用资料的提交或目录计数认定全部问题或正文已经交付

### Requirement: Confirm private unit progress separately from manuscript publication

只有成功保存的可复用完整私有单元 SHALL 按原有单元身份计入对应的片段进展。窗口进展与正式提交 SHALL 独立；预览、不完整流、拆分计划、发布意图、单元复用和已满足的发布修订 MUST NOT 仅凭这些状态增加正式提交或待审项。重复观察同一单元不得重复获得进展。已发布断点只证明对应尝试的成果。相同 Run、章节和模式 MUST NOT 单独作为复用依据，独立的新请求 SHALL 按当前修订和本次方向执行。重启沿用现稿与现有记录的核对规则，不重建缺失的写入或回执。

#### Scenario: Save a complete unit before the chapter is ready

- **WHEN** 长章流先有预览，随后保存拆分计划，再成功保存一个完整单元且仍有待写片段；另测该单元保存失败
- **THEN** 仅实际保存成功的完整单元提供一次对应的片段进展；两组均无该章正式提交、待审或可当作现稿的预览。保存失败仍按原错误处理

#### Scenario: Rewrite or append twice without resuming the first publication

- **WHEN** 主 Agent 在同一 Run 中对同章连续两次独立调用 `book_generate_chapter`，第二次使用第一次返回的有效修订并给出新的写作方向，未要求续办，模型可分别返回不同的完整正文；分别测试两次 `replace` 和两次 `append`
- **THEN** 两次均实际生成并各提交一次，两份回执各计一次对应提交；重写保留第二次生成结果，续写保留原文并按序各追加一次，不能把第一次的修订作为第二次已保存的结果
- **AND** 对照明确续办仍可用的已发布断点且现稿匹配时，复用原成果，零新增生成、提交或待审；现稿冲突时不以旧断点覆盖外改

#### Scenario: Keep a newer unfinished checkpoint when an earlier publication is cleaned up

- **WHEN** 同章同模式的第一次发布已成功，第二次独立写作只保存了可复用的私有片段，随后完成第一次发布的清理
- **THEN** 清理不能删除或满足第二次尝试的断点；该片段不计为正式提交，重开不自动执行，作者明确续办时仍按现稿与对应断点核对

#### Scenario: Explicitly resume the newer attempt after stopping mid-chapter

- **WHEN** 同一 Run 第一次写章已发布，随后对同章同模式另行写作，第二次真实保存一个完整私有单元后、剩余单元完成前用户停止。重开同一会话，现稿与必要依赖未变，作者明确要求继续第二次写作
- **THEN** 停止时现稿仍是第一次发布的版本，第二次仅保留私有进展。重开本身不派发、不写入；明确续办后复用第二次的完整单元，只生成剩余内容，不将第一次发布当成第二次已经满足
- **AND** 完成时仅新增一次对应的正式提交，保留的单元在最终正文中只出现一次。另测现稿已被外改时，沿用修订核对，不用旧断点覆盖外改

#### Scenario: Reopen after replacement but before the receipt

- **WHEN** 第 36 章已有发布意图，文件实际替换后、审阅确认与工具回执持久化前 Worker 异常退出
- **THEN** 重开保留现稿、可用断点和中断状态，不自动派发、不补造回执，未确认审阅仍报告信息不完整
- **AND** 作者明确续办且现稿仍与预期发布修订相同时不重新生成或替换，新调用不把已满足算作新提交；另行要求重写允许新修订，外部改稿不得被旧断点覆盖

#### Scenario: Reopen after the receipt but before checkpoint cleanup

- **WHEN** 单独试次确认第 36 章文件、主工具回执与对应私有发布断点同时存在，终态记录尚未追加，此时 Worker 异常退出
- **THEN** 重开仅保留一次原提交回执，原 Run 为中断，既有确认的审阅不重复生成；遗留断点不导致自动续写或重复替换。明确继续时仍按当前修订核对
