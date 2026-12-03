## ADDED Requirements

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

### Requirement: Verify both book-wide maintenance workflows against saved results

整书一致性和带样文整书润色的规模验收 SHALL 各使用正常 Writer Session、指定真实供应商配置和完整的独立作品副本。从一次作者发送启动，每项功能的一个 Run SHALL 连续处理至少 100 个不同的既有非空章节，不依赖追加「继续」或用故障打断再续跑拼接进度。用户的完整原作品文件 MUST NOT 被写入。脚本供应商和局部测试 SHALL 用于回归，不能代替真实规模案。

每个计入的章节 SHALL 有本项任务的可回读结果：一致性有实际检查及结论、相关修订与回执，润色有样文派发证据及完整提交或真实无需修改。空章、未尝试、待核对、重复提交和模型口头总结 MUST NOT 计数。100 章是验收线，不是工具上限。达到阈值后主动停止仍在运行的任务，或完成全部范围，SHALL 分别报告；未解决的阻塞故障 MUST NOT 被当成达到阈值后的验收停止。

#### Scenario: Establish real single-run scale without altering the original novel

- **WHEN** 两个独立副本分别收到一次整书需求，真实模型各自处理到规模验收线，验收在隐藏窗口或通过接口观察
- **THEN** 各自能从进度、实际派发和落盘修订确认至少 100 个不同章节的有效结果，没有未解决的阻塞性错误或额外的继续消息，原小说内容不变；主动停止时只记规模通过，不宣称整书已经完成

## MODIFIED Requirements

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
