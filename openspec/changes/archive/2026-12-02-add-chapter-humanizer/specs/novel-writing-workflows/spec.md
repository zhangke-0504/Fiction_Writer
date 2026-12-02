## ADDED Requirements

### Requirement: Humanize existing chapter prose on explicit author request

绑定小说的主 Agent SHALL 能发现并调用 `book_humanize_chapter`，将作者要求的自然化润色理解为修订已保存正文，而非起草、续写或重新创作。意图及范围 SHALL 由同一个主 Agent 根据当前指令、明确承接的上下文和选中章判断；后台 MUST NOT 按用户原话匹配任务模式，也不得在生成后自动润色。普通目录和只读委派任务不获得此写工具。

单章操作 SHALL 限于本书当前既有非空目标章。点名多章或明确要求全书时，Agent SHALL 按章节目录的稳定 ID 逐章处理受请求覆盖的既有正文；不补空章，不创建章节，不改其它作品、主体、伏笔或大纲，不把新增章自动纳入当前请求。只有明确指向选中章时才能据此确定范围；不能确定时澄清，不默认整书。仅讨论、分析或给建议 MUST NOT 触发写入。

#### Scenario: Interpret equivalent requests in the normal Agent loop

- **WHEN** 作者分别要求「把第三章的 AI 味收一收」和「第三章读起来太像模板，想让它自然些」并明确要落稿
- **THEN** 首次主模型请求先于任何专用操作，由主 Agent 发现并选择相同的章节润色能力；无关键词后台触发，也不改变第三章以外的稿件

#### Scenario: Target a set of existing chapters without filling gaps

- **WHEN** 作者要求润色指定的若干章，或明确要求全书，范围内既有已写正文也有空章
- **THEN** 只对受请求覆盖的非空章逐章处理；空章、其它稿件和章节目录保持不变，空章不计为已润色

#### Scenario: Do not infer authorization from a review-only or ambiguous request

- **WHEN** 作者只要求分析哪些正文显得生硬，或提出执行润色却没有可定位的目标范围
- **THEN** 分别提供只读结果或询问范围，不调用章节写工具，不解释为全书润色

### Requirement: Dispatch complete Humanizer instructions and saved prose

Writer SHALL 提供改编自上游 Humanizer 的内置 `humanizer` Skill，保留核心编辑流程、26 类判断信号、示例及不应修改的情形。信号用于判断表达是否机械，不作为词语黑名单。润色 SHALL 保持原稿的语言、叙事视角、事件和顺序、角色关系及口吻、伏笔与揭示时机；不因润色编造细节。自然、刻意或有叙事作用的写法不要求改动。首版以目标正文为准，不匹配作者样本，也不从附件、文件路径或个人设置自动取得风格样本。

每个润色请求 SHALL 复用本轮发送时选定的同一模型配置，通过已有协议适配器派发。实际请求 SHALL 携带完整适配指南、当前单元的原稿全文和适用作者约束，区分指令与稿件数据；只取终稿正文。不强制主 Agent 先显式加载指南或先读全稿，不换模型、不增加独立审校请求。日志区分指南加载、实际派发和实际提交，不记录正文或指南内容。

#### Scenario: Apply a long guide and the selected Session model

- **WHEN** 作者用某个已选模型配置润色能一次装入预算的一章，随后切换下拉选项
- **THEN** 本 Run 的正文请求仍使用发送时的配置，实际请求带上完整指南及该章全部可编辑原文，不以摘要、分析或修改建议代替终稿

#### Scenario: Cover a long chapter without silently shortening the guide

- **WHEN** 完整指南和可编辑正文不能同装入一次普通请求，但可以和任一可处理的正文单元共存
- **THEN** 沿用现有预算和有界恢复，按自然边界分段；每次仍带完整指南和当前单元原文，衔接文本只读，按原顺序拼接所有完成单元

#### Scenario: Preserve the original when the minimum request cannot fit

- **WHEN** 当前配置连完整指南和最小可处理正文单元都无法容纳
- **THEN** 返回可定位的预算不足原因，不发送截断指令、不更换模型、不改原稿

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

多章或全书请求 SHALL 依据本轮目标、每章实际提交修订或已处理无需修改的回执报告进度。空章、未完成、未尝试和已处理 SHALL 可区分；既有正文数量不能证明已润色。中断或重开 Session 不自动修改；作者明确继续时，对照现稿与可用回执，跳过仍有效的已完成章，重新读取未完成章，不能用旧基线覆盖新稿。核对无证据时不宣称完成，不要求全书预登记或独立状态机。

#### Scenario: Resume the unfinished chapters without rewriting the earlier results

- **WHEN** 同一 Session 的多章润色前几章已有可核对的处理结果，后续一章失败或停止，作者重开后明确要求继续
- **THEN** 重开本身不派发；明确继续后只处理原授权范围内的未完成项，保留仍有效的已完成章，分别报告冲突和真实处理结果
