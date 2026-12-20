## MODIFIED Requirements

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

## ADDED Requirements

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
