# Novel Writing Workflows Specification

## Purpose

规范小说专用工具与写作技能，包含关联资料维护、基于前文的单章写作，以及由 Skill 驱动、可明确继续的全书生成。

## Requirements

### Requirement: Story consistency skill and project tools

小说工作区 SHALL 提供可读取大纲、主体、伏笔和正文的上下文工具、可应用受校验变更的小说工具，以及指导剧情一致性的内置 Skill。Agent 增删改主体或伏笔时 SHALL 检查大纲和相关资产；增删改大纲时 SHALL 反向检查主体和伏笔。确定需要的联动变更 SHALL 通过共享写入路径应用并报告；无影响的内容 SHALL 保留，系统不能把格式正确等同于剧情一致。普通目录会话不依赖这组工具和规则。

#### Scenario: A subject fact changes across related story assets

- **WHEN** 用户要求 Agent 把留给主角钥匙的人从父亲改为母亲，夹具大纲和回收伏笔也明确使用原事实
- **THEN** Skill 读取大纲和相关主体、伏笔，Agent 对受影响的事实应用对应变更，明确引用仍有效，未相关的章节不被重写

#### Scenario: An outline change affects a related subject or foreshadowing

- **WHEN** 用户要求删掉大纲中某个情节点的安排，并且该安排关联人物与一条伏笔
- **THEN** Skill 反向读取人物与伏笔，Agent 检查并报告所需调整，经同一工具路径保存确定的修改或报告待确认的不一致，不靠匹配名字删除无关资产

### Requirement: Contextual single-chapter drafting and continuation

用户 SHALL 能在同一 Harness 输入框以自然语言要求生成或续写指定章节，不需要选择任务模式。写章 Skill SHALL 按目标章选取当前可用且相关的作品基本信息、风格、大纲、前文、主体和伏笔作为上下文；缺少可选材料不阻止生成；较长项目允许用有依据的早期摘要；每次实际生成正文的模型请求（包括整书任务逐章生成） SHALL 取回有效且相关的本书记忆，标记正文事实和计划的差异，并使用召回原文的版本作为提交前提；有省略时，模型 SHALL 能在输出正文前按章节 ID 只读补取有限的原文，并使用其版本作为提交前提。续写 SHALL 保留已有章节正文，只追加内容；普通生成 SHALL 不覆盖已有正文，重写须由本轮作者明确要求且作用于指明的目标章，不能仅由 Skill、历史或模型动作参数推断。写章 SHALL 共用后台实时预览、取消和最终 Markdown 提交流程。

#### Scenario: Continue using previous text and an unresolved clue

- **WHEN** 用户续写含有已有正文的章节，前章交代引线且关联伏笔尚未回收
- **THEN** 生成请求能看到原章正文、前章上下文、相关主体与伏笔，增量预览保留原文，提交后只有追加内容改变该章

#### Scenario: Cancel a draft without partial prose

- **WHEN** 用户在新章或续写的预览完成前取消
- **THEN** 不将生成到一半的文本写入正文，已保存的旧稿保持原样

#### Scenario: Retrieve an omitted passage before streaming a chapter

- **WHEN** 前章摘录省略了写作所需的事实，模型按章节 ID 和关键词或范围请求补读
- **THEN** 正文生成使用真实原文片段，不把取材阶段的文字当作正文预览；如果补读的来源已变化，不提交基于旧来源写成的正文

#### Scenario: A request for one chapter does not expand scope

- **WHEN** 用户在已有目录的小说里发送「只写第三章」且该章正文为空
- **THEN** 只调用写章能力补写第三章，不启用整书生成，也不创建其他资产或改写其他章节

#### Scenario: An existing chapter is replaced only on explicit current authorization

- **WHEN** 当前作者消息明确要求从头重写指定的已有章，或只要求查看该章且明确禁止重写
- **THEN** 只有明确要求重写的请求可在版本检查通过后覆盖指定章；禁止重写的请求即使模型给出重写参数，也不修改已保存正文

#### Scenario: Use cross-session evidence in the prose request

- **WHEN** 在新 Session 生成后续章节，作者要求延续超出近期上下文的早期线索
- **THEN** 独立正文请求（而非仅路由 Agent）收到已保存的相关证据和约定；若该证据写作期间变了，不将本次生成稿提交为正文

### Requirement: Story materials can be generated independently

For a bound book and an authorized local writing task, the Harness SHALL allow the author to generate a subject description, a clue description, an outline, or chapter prose without first creating another category of story material. A new chapter MAY require its chapter-catalog entry to be committed before prose generation because the entry identifies the target document; it MUST NOT require a subject, clue, or populated outline. An unanchored clue MUST be representable without fabricated chapter IDs or placeholder chapters. Local generation MUST NOT require whole-book goal activation or count its output against a whole-book completion target.

#### Scenario: Generate one subject in an empty book

- **WHEN** the author asks only for a new subject description and no other story assets or prose exist
- **THEN** the subject tool generates and commits that subject with a real stable ID, without creating a clue, outline content, chapter, or whole-book goal

#### Scenario: Generate an unanchored clue in an empty book

- **WHEN** the author asks only for a new clue and the book has no chapter catalog or established assets
- **THEN** the clue tool commits a non-empty description without inventing setup/payoff chapter IDs or creating placeholder chapters, and the local task is not reported as a whole-book task

#### Scenario: Generate an outline without populated assets

- **WHEN** the author asks only for an outline and the book has no populated subject, clue, or chapter prose
- **THEN** the Agent can compose and commit the outline through the existing outline write tool without generating those other materials or activating a whole-book goal

#### Scenario: Generate chapter prose without other story materials

- **WHEN** the author asks only for prose in a new chapter and the target chapter does not yet exist
- **THEN** the existing catalog-and-draft path creates and commits only the requested chapter entry and prose; no subject, clue, populated outline, or whole-book goal is a prerequisite

### Requirement: Relevant existing material informs independent generation

For each generated target, existing material that is relevant, usable, and safe SHALL be prioritized for inclusion in the actual generation request within the existing budget. Tool-side context selection MUST distinguish source discovery from source use and from author-required evidence: a missing, blank, unrelated, or unsafe optional source MUST NOT block an otherwise authorized independent generation. A source explicitly required by the current author MUST NOT be silently omitted while claiming that the requirement was satisfied. Sources used to generate a candidate SHALL retain enough type, ID, revision, and excerpt provenance to protect the write against changes to those sources. For outline composition in the main Agent, a stable source link and a delivered excerpt identify the source revision to guard; a link alone does not require reading the whole document. Unrelated source revisions MUST NOT by themselves invalidate the write.

#### Scenario: Generate a subject using related manuscript evidence

- **WHEN** a single subject is generated and the book contains related subject, clue, outline, and chapter evidence plus unrelated distractor material
- **THEN** the actual subject-generation request includes the relevant usable evidence with source identity and revision, excludes unrelated material, and only the requested subject changes

#### Scenario: Generate a clue using existing story materials without requiring anchors

- **WHEN** a single clue is generated in a book with related subjects, outline material, and relevant prose but the author has not assigned setup or payoff chapters
- **THEN** the actual clue-generation request uses available relevant evidence and commits the clue without requiring fabricated or pre-existing chapter anchors

#### Scenario: Generate an outline using existing materials

- **WHEN** the author requests an outline update and related subjects, clues, and saved chapter prose exist alongside unrelated or unread assets
- **THEN** the outline-composition request can use the relevant current material, the write checks the outline and sources actually used rather than requiring unrelated assets to be read, and valid existing references are preserved

#### Scenario: Generate a chapter using relevant and stage-safe context

- **WHEN** a chapter is generated with related outline, previous prose, subject notes, an optional blank asset, and a clue whose payoff belongs to a later chapter
- **THEN** the actual prose request includes relevant available context and the clue information visible at the target stage, omits the protected payoff and blank optional asset, and does not block solely because of the optional material

#### Scenario: Preserve an explicit author constraint when its evidence is unavailable

- **WHEN** the author explicitly requires a chapter to follow a specific saved subject fact but that fact is missing, blank, changed, or cannot be safely included
- **THEN** the tool reports the affected requirement and does not claim that the requested constraint was satisfied or commit prose as if it had been

#### Scenario: Guard only source revisions actually used

- **WHEN** a source included in the generation request changes before commit, or an unrelated source changes while generation is in progress
- **THEN** the candidate based on the changed included source is not committed, while an unrelated source change alone does not create a false conflict; the target's own revision remains protected

### Requirement: Batch generation preserves per-target context and write outcomes

Existing same-kind asset batches SHALL associate relevant source material with each target rather than treating all batch evidence as interchangeable. The asset request MUST label the supporting sources by target and MUST NOT present another target's unrelated evidence as shared context. Batch size and target validity SHALL remain bounded by the existing tool contract. When the provider explicitly limits the output of a generation request for independent same-kind assets, the writing workflow SHALL continue within the authorized batch by retrying only unresolved targets in smaller groups. An unresolved individual target SHALL receive a shorter generation assignment that retains its requested facts, relationships and target identity when such a subdivision is possible. The workflow MUST preserve actual commits and MUST NOT parse or execute incomplete structured output, repeat a successful write, or split changes the existing tool requires to commit together. When multiple chapter drafts are explicitly authorized in one Run, the existing one-chapter tool SHALL be called per target; a later chapter may rely on an earlier one only after its prose is actually committed. Results SHALL reflect actual per-target commits and failures, not candidate generation alone.

#### Scenario: Generate a batch of subjects with distinct source relationships

- **WHEN** one subject batch contains two targets with different relevant existing materials and a separate unrelated distractor
- **THEN** each target is generated using its own associated context, neither target inherits the other's unrelated facts, and each receipt corresponds to its actual saved revision

#### Scenario: Generate a batch of clues when one optional source is blank

- **WHEN** one authorized clue batch has multiple targets, one has usable related sources, and another has only a blank optional discovered source
- **THEN** the usable source informs its target, the blank optional source does not block the other target, each clue retains valid IDs and references, and incomplete or failed commits are not reported as saved

#### Scenario: Generate multiple chapter drafts sequentially

- **WHEN** an authorized Run requests more than one new chapter and the first chapter is committed before the next chapter tool call
- **THEN** each call writes only its target chapter, the later request may use the newly saved earlier prose, and no uncommitted candidate is treated as established story fact

#### Scenario: Preserve whole-book behavior as a separate regression

- **WHEN** a complete-novel request uses the existing whole-book goal flow
- **THEN** the existing goal activation, saved-material checks, chapter sequence, and completion result continue to follow the whole-book requirements independently of local-generation tests

#### Scenario: A limited asset batch yields its independent descriptions

- **WHEN** a provider ends a multi-target subject or clue generation request at its output limit and each outstanding target can be generated independently
- **THEN** the writing workflow retries the unresolved targets in smaller batches under the existing authorization, keeps each target's supporting evidence and canonical references, and records each committed revision once. The incomplete output contributes no saved description.

### Requirement: Skill-driven whole-novel generation

对绑定小说会话中明确要求完成整本小说的自然语言指令，Agent SHALL 在同一 Run 按需检索、加载 `generate-novel`，根据用户的目标和现有作品决定要生成或补齐的产物，通过小说工具保存。Harness MUST NOT 固定实现「大纲 → 主体 → 伏笔 → 目录 → 正文」的阶段调度。正文 SHALL 逐章使用单章流式能力，默认复用已有资料和非空正文。正常整书 Run SHALL 支持按「Fact-only correction of newly drafted chapters in the same run」的范围按需纠正其自身新稿的明确矛盾，不因生成或续接授权修改原有或复用的非空正文，也不增加强制审校阶段。整书中由 AI 新增或补空的主体和伏笔说明 SHALL 使用专用生成能力，不通过通用资料写入绕过生成校验。

作者要求创作一部由明确 N 章组成的完整故事、且没有限定章节子集时，即使未使用“整书／完整小说”等固定词语，也 SHALL 被视为完整作品意图。整书执行 SHALL 以本 Run 针对当前作品、会话和作者消息的有效 `novel.register` 或 `novel.resume` 范围登记为依据。Agent SHALL 复用既有核对，区分作者明确要求整书交付、明确指向原整书的续接与单章生成、局部增补或局部续办。仅检索或实际加载、送达 Skill、存在旧整书记录、已有章节数量或先前的局部写入，均 MUST NOT 授予整书执行权限、要求激活目标或自动恢复旧目标。本轮只做局部写作时 SHALL 保留原有局部范围、章级前提和选档，不受本章或本动作无关的整书产物约束。

已登记的整书执行 SHALL 通过现有工具核对和激活完整有序的整书目标。激活须有本轮匹配的范围登记和实际送达的整书指南；加载 Skill 或登记若干单章动作不等同于激活目标。当前整书范围已登记但尚无活动目标时，MUST NOT 以普通单章请求派发正文；工具 SHALL 返回可操作的缺目标反馈，Agent 仍可读取现稿并按已核对的范围激活目标。与活动整书目标绑定的正文子请求 SHALL 使用既有 `long-writing` 用途并受已保存供应商能力和既有策略上限约束。

有效整书任务 SHALL 能在一次作者请求和同一用户可见 Run 内跨多个有界执行窗口继续，按实际提交推进 100 章和 1,000 章的目标。持久目标 SHALL 保留可核对的完整有序范围、稳定章节 ID 和待办，向工作请求提供当前所需的有界部分及分页入口。大纲和目录 SHALL 能按相关卷、章节范围或单项分步生成和提交，每次只处理原范围内能独立完成的内容。检查进度和继续生成所需的取材 SHALL 能按目标、分页和来源修订进行。完成核对 SHALL 覆盖完整持久目标，而单次处理的页或窗口仅代表当次进度。

同书同会话作者明确续写时，已有有效整书记录 SHALL 沿用原目标、章节顺序和所需资料，仅对照现稿与回执补缺；若此前未成功登记而原整书要求、章数、目标章和现稿均可核对，Agent SHALL 能通过现有工具补登记完整目标并复用已落盘正文，不伪造恢复记录，也不把剩余章节拆成新目标。缺证据或存在冲突时 SHALL 明确指出，不猜测或覆盖现稿。续写不依赖特定作者措辞。

整书完成状态 SHALL 以本次约定的产物及目标章节 ID 为准，核对实际落盘和引用：有非空大纲、带说明的主体、有说明且有效绑定埋设与回收的伏笔，以及所有目标章正文。本次约定、生成或明确供目标章使用的主体／伏笔 SHALL 按具体身份核对非空说明和相关引用，不得以存在另一份完整资产代替；与本次无关的旧占位不得阻塞。整书续接 SHALL 保留已确认的资产范围，不得为宣称完成而缩减。目录、计划、摘要或模型自称完成不足以记为已完成；缺失项 SHALL 可定位，即使执行结果是全部目标章均已保存。

#### Scenario: Generate the Odyssey from one natural-language request

- **WHEN** 用户在新建无正文和资产的小说会话，只发送「基于神话故事奥德赛来写10章内容」
- **THEN** 在同一 Run 内实际使用写作 Skill 和小说工具，不需要作者再发送继续或补充指令；保存非空大纲、带可用说明的主体、带说明且关联有效的伏笔和全部 10 章正文。实际写章请求含相关资料，不能因正常说明被误判而重复试探或耗尽往返。受控回归和使用实际供应商的程序化验收均核对磁盘产物与派发，不要求固定工具顺序或用调大往返上限替代取材修复。

#### Scenario: Fill a partial novel without replacing authored chapters

- **WHEN** 整书 Skill 处理一个已经保存了部分资料和正文、还有空白章的已有目录
- **THEN** 保留可用资料、现有章节的稳定 ID 和已保存正文，只补请求范围里的缺项，并按实际保存结果计数

#### Scenario: Empty chapter files do not count as a completed novel

- **WHEN** 受控模型建立整书目录后在目标章仍未提交正文时宣称已经生成全书
- **THEN** 后台核对 Markdown 后报告未完成和实际完成章数，不将空目录或模型消息标记为整书完成

#### Scenario: Ten saved chapters do not mask empty required subject descriptions

- **WHEN** 十章都已落盘，但本次要求的若干主体只有名称和类型，即使另有一张完整卡和有效伏笔
- **THEN** 整书核对保留真实的十章进度并列出未齐的主体说明，不能成功结项；补齐这些资料后重新核对，不重写非空章

#### Scenario: A registered whole-book request cannot draft before goal activation

- **WHEN** 本轮有效整书范围已经登记，Agent 在整书目标尚未激活时调用写章工具，即使另有该章的草稿登记
- **THEN** 返回 `novel_goal_required` 与登记或续接指引，不派发该正文请求，也不提交正文；Agent 经现有工具激活完整目标后可调用同一写章工具，实际请求使用 `long-writing` 并按供应商能力夹紧

#### Scenario: Continue a partial whole novel without repeating saved prose

- **WHEN** 作者在同作品同会话明确说「继续」或同义表达，指向上一个未完成的整书任务；一例已有有效目标记录，另一例从未登记但能核对原目标和现稿
- **THEN** 前者恢复原目标，后者补登记完整目标，两者均保留原有章节 ID、顺序、所需资料和已写章修订，只为剩余空白章派发受供应商能力约束的长写作请求；不要求再批准，不重放旧参数

#### Scenario: Recover early length stops without starting a second whole-book Run

- **WHEN** 作者在同一会话续写部分完成的整书，主 Agent 在本轮范围登记前明确触限。另一例在有效范围登记后、整书指引送达前触限
- **THEN** 同一 Run 通过 Harness 的控制阶段续接推进缺失步骤。以当前作者指令登记续接范围，实际送达完整指引后沿用现有目标激活和现稿核对，再保存下一未完成章。已有章 ID、顺序和修订保留，无需作者再发一条「继续」

#### Scenario: A separate single-chapter request keeps its own budget

- **WHEN** 作者明确只要求写指定一章；同会话有已完成的整书历史或尚存的整书续接记录，Agent 检索或实际加载并收到整书指南，但没有本轮有效整书登记
- **THEN** 按普通单章请求执行，不因历史或指南要求整书目标、不恢复或清除旧记录、不继承旧整书方向、不改用整书额度

#### Scenario: Add one chapter without redefining the whole book

- **WHEN** 已有十章实际保存，作者只要求补第十一章并更新该章大纲，整书记录中另有该章用不到的未齐资料
- **THEN** 在本轮现有局部范围内保存新章目录、正文及对应大纲，不登记或激活十一章整书目标；本章实际依赖仍须满足，已存十章和无关资料不改，不因无关整书资料报 `novel_incomplete`

#### Scenario: A denied whole-book candidate does not take over a local follow-up

- **WHEN** 作者明确承接一处局部待办，整书记录仍可供参考，Agent 在收到整书指南前后提出 `novel.resume`，该候选经既有范围核对被拒
- **THEN** 拒绝不激活整书、不影响已有或后来取得的合法局部范围；定向读稿后仍可按普通局部路由收尾，不为消除失败改用更大写入权限

#### Scenario: A concise ten-chapter request selects the whole-work goal

- **WHEN** 绑定作品中已有设定或待写章节，作者本轮只说「生成10章内容」，且没有限定只写某几章
- **THEN** 主 Agent SHALL 按十章完整作品交付理解，使用现有 Skill 和范围工具，登记 `novel.register`（`count: 10`）并核对完整有序目标，在激活前不写入大纲、章节目录、主体、伏笔或正文；不得用十个 `chapter.draft` 局部项替代整书目标。已有章节 ID 和正文按原规则保留

#### Scenario: One author request completes a 100-chapter or 1,000-chapter novel

- **WHEN** a controlled provider can complete each bounded request for an authorized 100-chapter or 1,000-chapter goal and the work spans multiple execution windows
- **THEN** the same visible Run advances without another author message, requests only bounded portions of the catalog and plan, reuses valid earlier commits, and preserves chapter order and IDs. The final result verifies all required artifacts and chapter revisions on disk without requiring any one model response to contain all chapter IDs, the entire outline, or multiple chapters of prose.

#### Scenario: Full verification of a continued novel against its original goal

- **WHEN** 已有部分正文的实际整书续写取得新的目录、资料、章节提交，并经过多个有界窗口或经核对的续接
- **THEN** 继续使用原目标的全部稳定章节 ID、章序、写作方向与必要资料。只有最终全目标核对和磁盘回读确认全部目标章有正式正文、此前已完成的章节修订得到保留、约定的大纲和资料关联完整时，才能报告整书完成。新增章按匹配的提交回执与修订计数。

### Requirement: Generated foreshadowing uses canonical workspace references

管理式作品工具 SHALL 提供可查询的稳定章节、主体和已由校验器识别的情节点 ID，不要求模型从截断的大纲文本猜测。伏笔可以先保存非空说明，尚未确定的埋设／回收章 SHALL 省略字段，不为生成而伪造引用或创建占位章。已确定的新伏笔排期 SHALL 使用已存在的目标章节 ID；只有实际绑定有效章节才满足整书的伏笔交付标准；旧稿中有效的情节点关系 SHALL 继续可读取与校验。任何新增无效引用 MUST NOT 落盘；工具 SHALL 把可定位的无效引用和实际提交结果返回给当前 Agent。Agent SHALL 先重查事实再有限次修正；无法解析时报告未完成，不虚构目标、删除所需关联或绕过校验来继续写正文。

#### Scenario: Repair an invalid beat reference supplied by the model

- **WHEN** 模型尝试把 `clue/hint-troy-embers` 的埋设点指向校验器不存在的 `beat/beat-departure`，而工作区有真实的可对应章节
- **THEN** 不保存该无效伏笔；模型收到结构化的拒绝结果，能读到真实 ID，改用对应章节后重新提交，并在写受影响的正文前验证关联有效

#### Scenario: Unresolvable associations are not dropped to claim success

- **WHEN** 模型尝试保存带未找到的必要埋设或回收关系的伏笔，且有限次检索与修正仍无法定位真实目标
- **THEN** 保留已经有效提交的稿件，明确指出待修复的伏笔关系，不提交无效关联或将缺少必要关系的整书标成成功

#### Scenario: An unscheduled clue can be bound after its description is saved

- **WHEN** 本轮整书生成的伏笔尚未确定埋设或回收章节
- **THEN** 可先保存说明，整书核对仍列出该伏笔的关联缺口；明确排期后可为同一份说明补上真实章节 ID，不重建卡片或重写已保存正文

### Requirement: Streamed chapter failures are distinguishable and non-committable

写章工具 SHALL 在收到协议认可的完整正文结果并通过取消、版本和写入校验之后才提交。供应商明确输出触限、缺少有效终止的流及 Writer 本地篇幅保护 SHALL 分别处理且有可区分的诊断。无法恢复时 SHALL 返回可区分的失败结果。中断或触限响应中的部分预览 MUST NOT 进入已完成片段或正式正文，也不得计入完成。收到响应头后的暂态不完整流只有在未取消、当前生成单元未写入且版本前提仍成立时，才允许在同一 Run 对该单元自动重试一次。该重取与响应头前的连接补发共用同一待写单元的额外派发总额。

对 `draft`、`append` 和明确授权的 `replace`，写章工具 SHALL 支持用单个完整请求交付普通章节，并能按场景或情节段落分次生成与拼合长章。整章或章内请求明确触限时，有可拆分的未完成工作就 SHALL 在同一活动 Run 中重排更小的生成单元并自动继续。触限后的缩小请求须改变未完成单元的范围，且保留原定交付和作者约束。每次新增正文请求 SHALL 使用适用的本书资料、当前情节目标、所需的衔接与此前已完整生成片段的相关尾部。各请求用到的正文和资料 SHALL 继续受原有来源修订与情节披露限制保护。私有片段用于同一章的内部衔接，跨章已发生事实 SHALL 来自已提交的正文。

整书正文请求 SHALL 以适用于正文的有界流时限区分启动、空闲和总时限。响应头后的明确本地流时限终止 SHALL 保留 `timeout` 分类，可通过同一活跃 Run 缩小当前未完成段落继续，前提是该单元尚可拆分、有效范围和来源修订仍成立且作者未取消。使用段落目标匹配的实际额度，保留已有完整片段；最小单元仍受阻时记录实际原因并保留断点。未完整终止的候选不得进入正文或完整片段。

通过正常终止取得的完整片段 SHALL 能成为可恢复断点。正式章稿一旦完成 SHALL 经现有提交流程一次交付，`append` 只增补原正文，`replace` 仅在明确授权的目标章生效。普通 `draft` 保留不覆盖已有正文的规则。`insert` 的局部篇幅、既有锚点、候选校验及相关提交流程继续适用。取消、冲突或拆到无法继续时 SHALL 定位章节、原因和剩余部分，保存可用断点和已提交成果。

#### Scenario: Chapter three stream closes without a terminal event

- **WHEN** 在前两章已保存后，Messages 的第三章流返回部分文本但缺少正常终止事件
- **THEN** 第三章报不完整流，正式正文仍未提交。若允许重试，至多一次且只重取中断的生成单元。再次失败时前两章及其修订保留，第三章仍待完成，依赖第三章的后续正文等待其提交

#### Scenario: Chapter three reaches the model output limit

- **WHEN** 供应商在第三章整章调用或其中一个未完成场景上明确报告输出触限，其余较小请求可以正常完成
- **THEN** 工具清除该次截断的预览，从已完整生成的片段接上，把未完成场景缩成更小的情节段落，在同一 Run 内交付完整第三章。该场景可再次拆小，已完成片段只出现一次，前两章及其修订保留。

#### Scenario: A long append uses current evidence without rewriting the chapter

- **WHEN** 作者要求续写已有章，供应商只接受分段输出，且后接章有需满足的衔接条件
- **THEN** 续写保留原章正文，分段末尾和后接条件指导后续片段。最终 Markdown 只追加完整的新正文，所有已用来源修订仍有效，写章请求不提前披露未来事件。

#### Scenario: Whole-book prose times out after headers while the chapter is still pending

- **WHEN** 整书正文未完整终止并命中响应头后的本地流时限，待写单元仍可拆为自然衔接的小段
- **THEN** 同一 Run 清除该次的预览，从已完整核对的片段接上，变更未完成单元的边界并继续。本地记录关联原及续接 span 与真实时限分类。只有完整章节经既有提交流程写入时，才计为实际完成。

#### Scenario: Optional whole-book source selection reaches its output limit

- **WHEN** 写章所需的上下文已核对，额外选材请求明确触限
- **THEN** 截断的选材调用和文字均不进入正文请求。同一写章工具仍可使用已核对的必需资料继续，维持作者约束与引用修订，记录本次额外选材因触限略过。缺失的必需证据仍按原规则阻止写入。

#### Scenario: Reasoning consumes the entire whole-book prose allowance

- **WHEN** 整书正文请求明确触限，流证据表明额度主要用于推理且尚无可用正文，当前协议及模型支持低推理强度
- **THEN** 后续整书正文请求可在同一 Run 使用已支持的低推理档，实际出站设置可查。保留同一模型、作者目标、来源修订及写入规则，缩小已触限的待写段。不完整的输出仍不计作正文或断点。

#### Scenario: An eligible minimum prose unit changes its effective reasoning setting

- **WHEN** 最小待写段明确触限，现有供应商适配器确认同一 Run 的实际推理档刚从原设置变为可用的低档，且来源修订仍有效
- **THEN** 可用新的请求身份再派发同一待写段一次。已完整的邻接段不重写，实际派发和旧触限可关联。低档仍失败时保留原停止边界和断点。

#### Scenario: A source changes between completed fragments

- **WHEN** 已取得一个完整片段，作者随后修改该片段实际依据的资料或目标章，同时下一片段在生成
- **THEN** 提交检查发现变化，依据旧输入的片段不进入正式稿件，工具定位冲突并保留此前已提交的章节。无关资料的变化本身不使片段失效。

#### Scenario: The provider cannot complete the smallest useful prose unit

- **WHEN** 有限次缩小生成范围后，供应商仍明确触限，且未完成部分无法在保留作者要求的情况下再拆
- **THEN** 任务停止派发重复的请求，报告可定位的剩余工作，并保留完整的可恢复片段。只按实际落盘的正文计入已完成章节。

### Requirement: Resume the pending chapter request after a transient connection failure

写章正文在收到响应头前发生符合 Harness 条件的暂态连接故障时，写章流程 SHALL 在同一写章调用中复用原正文请求和当前待写单元。连接补发及同一待写单元的其他恢复遵守 Harness 的五次额外派发总额。每次连接补发前 SHALL 复用现有核对步骤，检查取消、目标及已用来源修订、章节顺序和适用锚点。补发耗尽或核对受阻后 SHALL 以实际原因返回，保留已核对的完整片段、待写单元和已提交稿件。完整响应及最终稿件沿用现有验证和提交规则。

#### Scenario: Recover a pending prose unit after previous progress

- **WHEN** 此前的章或片段已有效保存，当前正文请求连续五次在响应头前遇到暂态连接故障，第六次返回完整正文，且各次派发前的核对通过
- **THEN** 原写章调用继续推进。已有片段保留原顺序，生成成功的片段计入一次，整章经现有提交检查正式写入一次，已有章的修订保持原值

#### Scenario: Preserve a chapter checkpoint when recovery stops

- **WHEN** 同一待写单元的额外派发额度用尽，或退避期间作者取消、目标或已用来源修订发生冲突
- **THEN** 仍受阻的待写单元正式提交数为零。已有正式写入和可恢复片段保留，失败或取消可定位到该章及原因，同一会话继续时核对当前修订与剩余工作

### Requirement: Durable progress and explicit continuation

整书运行与分段写章 SHALL 维护已约定目标、当前工作位置、基于实际产物的完成进度及可用的完整片段断点。可以自动恢复的输出触限 SHALL 在当前活动 Run 内继续执行。失败、取消、应用退出或 worker 重启 SHALL 保留已提交产物和已有可用断点。应用或 worker 启动与会话打开本身不重新派发写作请求。作者停止或执行环境重启后，用户 SHALL 能在同一 Session 通过自然语言明确继续。

续写 SHALL 先核对当前 Markdown、作者范围、适用来源修订和实际提交。工具 SHALL 从仍有效的断点继续缺失部分，或在可重新取材的情况下重做过期片段。缺少必要资料或发生无法解决的版本或授权冲突时 SHALL 定位问题。正式提交与进度更新之间发生中断时 SHALL 对照现稿与提交记录恢复实际状态，已生效的写入只记一次。续接不重建已有目录或重复写入已完成章节。没有新创作方向时 SHALL 沿用原写作指令，有明确的新指令时以新要求为准。参考文件仅用于当次请求，不随续写信息复制。

#### Scenario: Resume after chapter three fails and the application restarts

- **WHEN** 前两章已提交，第三章未提交且任务失败，作者重启应用后在同一 Session 发送「接着写完」
- **THEN** 重启本身不写文件；新请求使用同一 Agent 和 Skill 入口，核对现稿后从第三章继续，前两章及目录的稳定 ID 与原正文保留

#### Scenario: Continue with the original direction unless changed by the author

- **WHEN** 原指令包含可验证的题材、视角或风格约束，中断后仅请求继续，或继续时给出明确的新方向
- **THEN** 仅请求继续时下一章沿用原约束，明确的变更以当前消息为准；不改写已有正文，不恢复未重新附加的参考文件内容

#### Scenario: A changed prerequisite makes the previous plan invalid

- **WHEN** 作者在中断后修改作品，导致原任务的目标章或关联前提不再有效，再请求继续
- **THEN** 依据磁盘上的最新作品指出不满足的前提，不按旧计划覆盖作者改动或错误宣称完成

#### Scenario: An application restart preserves a complete fragment without restarting the job

- **WHEN** 第三章某个完整片段已保存到私有断点，随后作者停止任务或应用／worker 退出，且第三章尚未正式提交
- **THEN** 重新启动和打开会话时没有自动模型请求或稿件写入。作者在同一 Session 要求继续后，系统核对目标及来源，复用仍有效的片段，补写剩余部分并提交一份完整第三章。

#### Scenario: A committed chapter is found before its progress update

- **WHEN** 已完成第三章的 Markdown 提交，但应用在保存对应任务进度之前退出
- **THEN** 显式续接时用实际提交记录和当前稿件认定第三章已保存。已提交的章按实际版本计数一次，后续写作从下一未完成目标推进。

### Requirement: Task-scoped generation of story asset descriptions

小说工具 SHALL 提供单项或有界小批的主体／伏笔说明生成，适用于作者直接要求或经当前作者指令明确承接的同会话方案、待办中的新增、补空或更新。单独请求与整书 SHALL 共用这项能力；生成工具 SHALL 为当前类别使用对应的内置 System 模板与本书的版本化资料，不同类的模板不混入此次请求。主体模板 SHALL 区分人物、物品和场景，要求能指导写作的身份／动机／关系、功能或约束，区分长期设定、已发生的变化和计划。伏笔模板 SHALL 分开产出可见线索与埋设动作、回收真相与方式，使其能分别取用；关联 SHALL 使用当前工作区已有的稳定 ID 并保留有效旧关系。

AI 生成的说明 SHALL 有非空 Markdown 正文，不得只含元数据或明确占位。工具 SHALL 在提交前校验候选范围、正文、类型、引用和版本。补空只改空白或明确占位的说明；更新有内容的资产 SHALL 位于本 Run 有效的作者范围，保留不受影响的资料。已确认方案内的新增 SHALL 直接使用该范围，不要求确认句再次写出资产名称、ID 或创建动作；对本轮指向明确的同会话待办，经核对的资产更新 SHALL 依据其有效动作与目标，不要求本轮复述名称、ID 或更新动词；未被当前作者采纳的提案或待办本身不形成执行范围。不符合权限或校验的候选 MUST NOT 落盘；回执 SHALL 区分实际提交与失败。手工创建占位、历史资料读取及其有效引用仍受支持。候选在提交前 SHALL 通过与章节取材共用的可用段落及阶段校验，确保生成主体的稳定设定和生成伏笔的单独可用埋设／回收段落能被写章能力识别。必要时只规范化本次尚未保存的候选结构；已有非空说明的可见读视图修复 MUST NOT 改写源文件或扩大授权。

#### Scenario: Repair an existing empty subject using the current manuscript

- **WHEN** 已写完的小说存在空说明，作者只要求补指定主体
- **THEN** 主体请求可读取与该主体有关的现稿依据，保存说明并保持其 ID；不把原稿未证实的设想写成已发生事实，不改动已有正文或无关资产

#### Scenario: Generated fields without a description are rejected

- **WHEN** 资产模型为授权的目标只给名称和类型、留空，或用「待补」当说明
- **THEN** 未保存该无效结果，回执指出需补的资产；取消、过期版本和无效新增引用也不得出现成功提交证据

#### Scenario: Add a reveal after the rest of the book already exists

- **WHEN** 作者要求新增一条与已有物品和已保存章节相关的伏笔
- **THEN** 伏笔生成请求带关联主体说明、真实章节锚点和相关现稿；生成可见线索与回收内容，按请求仅提交该伏笔，不擅自改写关联章节

#### Scenario: An asset result is validated for the writer before it is saved

- **WHEN** 本次候选非空但缺少书写工具能使用的稳定设定，或伏笔把真正回收结果混在唯一的埋设段落中
- **THEN** 提交前指出缺失的可用部分或在候选内明确分开；合格才可保存，不产生「生成成功但写章无法识别」的结构错误，也不要求为尚未确定的章节补逐章说明

#### Scenario: Create the assets for an approved antagonist proposal

- **WHEN** 绑定作品的会话已展示有明确关联范围的反派和伏笔方案，作者回复「嗯，就按这个来改」而未列资产名称或 ID
- **THEN** 使用同一会话确认的范围及已有主体的真实 ID 走资产模型请求，合格结果真实提交；不得仅因确认句缺少创建关键词而在派发前拒绝，也不得生成方案外资产

### Requirement: Apply a registered exact edit to a story asset description

在绑定作品的普通 scoped 写作中，主 Agent SHALL 能按需发现 `book_patch_asset`，只对已有主体或伏笔的一处短说明文本执行确定性替换。调用只指定资料类型、稳定 ID、当前修订、精确短原文和替换文本，MUST NOT 接收全文、元数据修改或多文档批次。执行 SHALL 匹配本 Run 对同一目标和精确变更的范围登记。用于更新的事实 SHALL 基于可核对的现稿，不以历史计划或关键词代替证据；工具不得把短替换交给整份说明生成或另加模型审校。

原文锚点 SHALL 非空、符合单片段边界、在当前说明正文恰好命中一次，且命中的完整区间已在本 Run 按同一修订实际派发给主 Agent。无需读完整张卡；搜索预览、引用、未送达的页或旧修订 MUST NOT 充当原文。变更 SHALL 保留片段外正文、名称、ID、关系字段、已有引用和其他文件；不改、清空或整份替换说明不属于该动作。写入共享工作区路径时 SHALL 核对预期修订和取消，返回实际提交的目标和新修订而非原文或候选。版本变化、未读、锚点失败、未授权或取消时不提交；版本变化 SHALL 定向重读，MUST NOT 自动重放。

`book_apply_changes` 在普通 scoped 写作中 MUST NOT 接受主体或伏笔更新；对于有效参数走错入口的调用，反馈 SHALL 区分不支持的工具路由和格式错误，并按当前授权提示定点、受限同步或开放式更新的适用入口。开放式说明更新 SHALL 沿用有相应授权的 `book_generate_assets(update)`、当前读稿前提及原有全文候选审校。无法确定精确变更时不得改用更大的写权限；沿用有效的全文路径或保留待办。

同一资料尚有已提交场景需同步时，有效且匹配的精确登记 SHALL 仍执行原 `book_patch_asset` 路径，不得仅因目标待同步而把它转往生成工具；精确登记 MUST NOT 授予任何同步或全文更新权限。真实精确提交只能作为该动作的结果和可核对的新资料修订，MUST NOT 自动结清同资料未满足的同步项。

#### Scenario: Replace a verified current sentence without regenerating the card

- **WHEN** 本轮作者指向同一会话尚未完成的一处资料更正，主 Agent 只读到当前修订的一页原文就能核对该处并登记精确替换
- **THEN** 主体或伏笔定点更新只改这一处；名称、ID、关系字段、原有引用、其他说明段落和文件不变，不发起全文生成或额外审校，成功回执与磁盘新修订一致

#### Scenario: Reject a preview, an invalid anchor or a changed revision

- **WHEN** 唯一短原文只出现在搜索预览或未实际派发的页段中，或另一次调用的原文不命中、重复命中、超出局部边界、无实际变化，或登记后资料被另存了新修订
- **THEN** 区分读稿不足、锚点／范围错误和版本冲突，原资料及其他文档不变；当前修订需定向回读，过期参数不得重放

#### Scenario: Route a scoped asset edit away from the generic tool

- **WHEN** 已登记资料目标且参数合规，主 Agent 试图用 `book_apply_changes` 更新主体或伏笔；另一场景有用原有生成工具更新说明的授权
- **THEN** 通用调用的整批不提交，并提示如何按范围使用定点或生成路径；原有生成工具仍执行其既有候选审校，未取得合格裁决时不提交

#### Scenario: A pending sync does not redirect a valid exact replacement

- **WHEN** 本轮新建的主体已有待同步场景，当前作者对该主体的后续更新只授权短说明的一处精确替换，主 Agent 回读、登记并调用匹配的补丁
- **THEN** 只提交该短文变更并返回实际修订，不发起资料生成请求；把同一精确登记用于 `book_generate_assets(update)` 时零提交且不提示改走未获授权的同步，原未满足的同步不因补丁而计为完成

### Requirement: Required writing context is actually included in chapter requests

单章和整书 SHALL 共用一项写章内容构建能力。正文 System SHALL 规定本章场景目标、视角、连贯性、伏笔披露、语言／格式与动作限制；实际作者方向、章安排和作品资料作为独立数据。章节请求 SHALL 以当前目标章和目录顺序按需取用参与主体、已确立的章前状态和阶段可见的伏笔。工具参数中的 ID、现稿关联、命中正文及到期伏笔本身不把资料升级为必需。只有本轮作者原文明确指定所依据的材料缺失、空白或在当前阶段不可用时，才因该材料停止生成。作者要求的非空说明或可核验摘录 SHALL 包含在实际请求中；已有正文的版本与衔接约束保持不变。预算裁减 SHALL 优先裁可选资料，不能把必需资料变成仅有名称或 ID；不足时 SHALL 返回可定位的缺失、冲突或预算结果，不派发不满足前提的正文请求。

写章取材 SHALL 区分作品级设定、已保存的前文证据、本章计划和本章允许披露的内容。尚未到回收点的伏笔 SHALL 只提供适用的可见线索与写作动作，不把可辨认且受保护的具体回收事实提前注入；同一限制适用于取进的大纲、主体说明、记忆和补读。披露资格 SHALL 由来源、事实范围及目标章决定；实体名、普通引号词及共享局部文字的重叠 MUST NOT 单独将阶段允许的设定或线索标成缺失。遮蔽已识别的受保护事实时 SHALL 保留其余经核验的可用内容；旧资料不能确定边界时只用可核对的安全摘录或报告缺口，不以整段混合旧稿兜底。不得将经过埋设／回收排期当成已发生。正文请求使用的关键资料版本 SHALL 纳入提交保护。

遇到被阻塞的必需项时 SHALL 向 Agent 区分没有资产、没有说明、结构不符、已有说明但缺当前章可核验段落、引用或衔接冲突及预算不足，并给出实际受影响章／资产和适用的修复信息。不得将已存在的说明或未受影响的依赖对象列为待补空；同一修订下可用已知原文恢复就绪时不要求改写资料或扩写逐章卡片。

#### Scenario: Essential subject notes survive a tight input budget

- **WHEN** 本章明确要使用某人物和埋设某线索，同时有大量无关卡片和前文，且模型预算能放下必需块
- **THEN** 捕获到的正文请求包含该人物说明中的关键设定和线索可见内容，而不是只有名称；次要资料可裁减，另一个无关的空主体不会阻塞本章

#### Scenario: Do not dispatch when a required note cannot be included

- **WHEN** 本章必需主体说明空白、必要资料无有效出处，或最小可用资料和作者要求超出输入预算
- **THEN** 返回受影响目标及原因，不发送正文请求、不提交正文、不略过该必需资料

#### Scenario: Hide the answer from the setup chapter across context sources

- **WHEN** 第五章回收的答案也出现在伏笔全文、未来大纲或记忆计划里，当前要写第三章的埋设
- **THEN** 第三章实际正文请求收到可见线索和应做动作，但没有上述来源中的回收真相；生成第五章时可获得回收所需的真相和有效前文。未分类的混合旧稿不能作为规避披露规则的备用输入

#### Scenario: Shared terms do not remove a usable opening-chapter setting

- **WHEN** 已有主体说明、首章埋设段落和后续回收段都使用「人证」等普通引号词、相同角色名或相同的道具前提，而真正回收的身份或事件在后章
- **THEN** 有效主体说明和可见线索随首章请求派发，不报告空说明；后章受保护事实未出现在该请求。拆分同段的已标明私有事实时保留剩余有出处的设定，不因引号或共享短句丢整张卡

#### Scenario: A continuation reuses existing notes after a projection error

- **WHEN** 上次运行已有可用的主体、伏笔和目录，旧过滤规则把首章误报为资料缺失；作者发送「继续」
- **THEN** 重新从现稿解析阶段所需信息并实际发出首章生成请求，不要求用 fill 或未经授权的 update 替换非空说明，也不丢弃已登记目标和正常关联

#### Scenario: A source note changes while the draft is streamed

- **WHEN** 发送请求后，作者改动一份实际纳入的主体或伏笔资料
- **THEN** 基于旧版资料的结果不得提交，报告需重新取材；已有稿件不变

### Requirement: Writing inside existing chapters respects both continuity boundaries

对新增于已写章节之间的目标章，或对后方已有正文的旧章进行授权的续写或重写时，取材 SHALL 按当前章节顺序及稳定 ID 分别构造章前依据和后接章节必须成立的衔接条件。后接条件 SHALL 有可定位来源，并仅包含该任务所需的衔接事实；后章正文或事件不得作为早章已发生的记忆送入。已识别的衔接条件与写作安排发生明确冲突时 SHALL 返回可定位冲突，不得自行改动邻章、伏笔锚点或扩大改写范围。不可确认的必要衔接条件 SHALL 标明缺口。提交 SHALL 复核所用旧稿与本章位置是否仍然有效；授权在旧章锚点追加片段时，锚点两侧已写正文也 SHALL 作为衔接和保护边界。

#### Scenario: Insert a setup before an existing later chapter

- **WHEN** 作者在原第四章和原第五章之间插入新章，新伏笔的回收关联原第八章的稳定 ID
- **THEN** 写章请求可以使用第四章末的事实与原第五章必须保持的开场条件，不能得到后章整段正文或回收答案；排序变化不迁移回收 ID，未授权的旧章字节保持不变

#### Scenario: The next authored chapter rules out the proposed setup

- **WHEN** 已有后接章节明确要求人物从未见过某物，而提议让同一人物在插章里看到它
- **THEN** 返回冲突与来源，交给当前 Agent 和作者处理，不发送基于该矛盾安排的正文、不改写后接章节

### Requirement: Incremental mid-story entry connects assets outline and actual prose

在已完成的作品内，若作者直接要求新增角色和伏笔并指定剧情目标，或在同一会话确认这样一份已展示方案，小说工具 SHALL 支持在一次执行 Run 内关联增补。范围可以是一章的登场，也可以是多个目标处的中期迹象和后期登场。主 Agent SHALL 按实际剧情、大纲、现稿和作者限制选择合法的迹象、登场或回收位置；MUST NOT 用章数三等分或匹配作者措辞选择固定写作阶段；新角色说明用稳定 ID 关联作者要求数量的不同既有主体，伏笔绑定新角色及相关既有主体和有效章节锚点，大纲对应目标章／情节点记录该安排。正文生成 SHALL 使用相互一致的这些资料，并让角色实际登场、呈现伏笔可见线索；不能以只写资料或计划为完成。以本轮新增物品为增补主线时，物品同样 SHALL 用稳定 ID 关联作者要求数量的不同既有主体；相关伏笔、大纲与实际正文须符合作者指明的迹象和登场安排。尚未在正文回收的伏笔 SHALL 仍属计划，不能报为已回收。

对于每处已存在正文的目标，系统 SHALL 核验本 Run 有效范围、单次调用的目标章 ID、当前修订及唯一原文锚点，用必要的前后衔接与当前章节可披露内容生成且仅插入新增段落。新增过渡、线索或登场 SHALL 走 `chapter.insert` 和 `book_generate_chapter(mode=insert)`；确需替换已存文字时 SHALL 使用其独立的 `chapter.patch` 授权、`book_patch_chapter` 和原有审校。不把新增段落当成旧文替换，也不得因补丁否决或插入失败自动换路、整章覆盖、放宽回声检查或原样重发。大纲尚未反映该处安排且任务要求同步时更新相关大纲；已反映对决或登场时可沿用，不要求重复添加。保持旧正文锚点两侧与范围外章节、资料不变，不取得整章替换权。系统 SHALL 区分不同合法插入目标与重复提交同一处，不因已插入第一处而阻挡另一个有效目标。仅要求资料、禁止正文改动、未确认的讨论或无效锚点不允许写入；冲突或缺失 SHALL 可定位地返还同一个主 Agent。

作者直接要求补写，或在同一会话明确承接可见的场景选项时，`book_generate_chapter` 的定点插入 SHALL 能使用当前作品中已保存、可用的主体和伏笔，即使它们由较早 Run 保存。`stage` SHALL 只描述场景作用，MUST NOT 使插入依赖本轮创建资料、预先变更章节目录或重写整章。无效引用 SHALL 返回可定位的实际问题；不得把有效的既有引用当成缺失。资料创建回执只用于识别本次新建资料的后续同步，不用于判定既有资料能否作为插入取材。

关联正文提交后，主 Agent SHALL 能在同一执行范围内同步本次新建的主体或伏笔说明。工具 SHALL 根据同书、同会话、有效范围和成功创建回执识别目标，并核验资料和关联正文的当前修订。同步限于该资料与本次已提交片段相关的剧情事实与计划。主体保留稳定设定，伏笔区分可见线索和回收内容，既有的文档 ID、关系字段、章节锚点和无关段落保持原样。作者对资料或章节的限制优先，其他资料仍须具备明确授权。局部同步 SHALL 使用本轮独立登记的 `subject.sync`／`clue.sync`，用 `book_generate_assets(action=update)` 只传相应目标 ID 进入现有受限同步。缺少相应授权、版本或可核验场景证据时，不提交、不回落到普通全文更新。开放式更新仍限有独立授权的普通目标并沿用原有读稿与候选审校；同步和开放式更新不得混用在同一批。

同步 SHALL 用可定位的现有正文摘录支撑每项「已发生」状态，并区分迹象、登场、埋设和实际回收。计划中被实际剧情取代的安排 SHALL 在新建资料中对齐，尚未发生的内容保留为计划。实际回收按每条伏笔的正文证据核对。成功提交后 SHALL 记录同步所覆盖的关联正文版本及资料的提交结果。同步 SHALL 以自身提交或仍有效的现稿证据核对，不以识别出目标、其他资料更新或 Run 正常结束代替；同一同步目标在发现、登记和执行之间只核算一次。

执行结果 SHALL 以实际已提交的资料、大纲、逐处正文以及必要同步的有效回执为依据。仅目录字段或大纲提交 MUST NOT 被计为正文插入目标已完成。正文或同步部分失败时，保留已提交内容并指出具体缺项。可承接的续接 SHALL 先核对现稿与提交记录，复用有效结果并处理缺项。

旧直接增补的关键词流程、固定进度和按章序分段 MUST NOT 保留为无 scope 兼容路径或测试专用后门；关联增补 SHALL 经与其他写作请求相同的主 Agent 工具发现与调用路径。回归 SHALL 验证真实写入、关联、同步以及版本冲突，不以旧分支被命中为通过条件。

#### Scenario: A completed Odyssey gets a related antagonist who appears in the middle

- **WHEN** 完成上一条十章整书任务后，作者在同一作品发送「增加一个跟2个以上已有主体有关联的反派及他的伏笔，在故事中期登场」
- **THEN** 同轮保存一个反派说明及与至少两个不同旧主体的稳定关系、相关伏笔和对应大纲更新；实际在该作品剧情的中期增补登场及埋设段落，位置不由目录的固定章号区间决定。原有十章 ID、顺序、非目标正文及目标锚点两侧未改，不借新增请求重写后续章节或把预定回收说成已发生

#### Scenario: An old chapter is not overwritten when only notes or an invalid anchor are supplied

- **WHEN** 本轮只允许补说明，或准备插入时锚点不唯一、已有版本变化或与后续明确冲突
- **THEN** 不派发或不提交不可安全执行的段落，不回落到整章覆盖；主 Agent 仍能读现稿、修正授权范围内的安排或报告冲突

#### Scenario: A confirmed outline puts clues in the middle and the antagonist onstage later

- **WHEN** 在已经保存十章正文的海贼王设定书里，作者先要求规划与至少两个已有主体有关联的暗线反派，中期留多个迹象、后期登场，再回复「嗯，就按这个来改」
- **THEN** 执行 Run 实际新增具备有效关联的新反派和伏笔，对应大纲和多个中期章的埋设片段以及后期章的登场片段落盘；反派登场章可与伏笔计划回收章不同；未来真相不提前披露，未实际回收的仍仅为计划。原十章 ID、顺序、各处锚点两侧的旧正文和范围外内容不变

#### Scenario: A same-session choice adds a missing showdown using only existing story assets

- **WHEN** 十章已保存，娜塔莎、伊琳娜和毒针伏笔均是既有资料，第九章大纲已经安排对决但正文缺少对决，作者在同会话接受可见选项「补上对决」或同义表达
- **THEN** 主 Agent 使用真实已保存资料和当前锚点完成第九章定点插入，正文与相应回执能核对新版本；无需新增主体或伏笔、改目录关联、重复追加大纲、授权整章重写或让作者重复选项。原文锚点两侧、其他章节和无关资料不变

#### Scenario: Unavailable insert evidence is reported without counting a catalog change as prose

- **WHEN** 插入引用不存在的资料或用了过期的目标章版本，目录字段之前已被提交但该场景仍未落盘
- **THEN** 返回实际丢失的引用或版本冲突，正文不提交；目录提交不使正文目标变为已完成

#### Scenario: A newly created antagonist note follows the actual scenes

- **WHEN** 作者直接要求新增相关反派、中期迹象和后期登场，反派和伏笔说明先按计划创建成功，后续第 5、6 章的实际埋设及第 10 章登场与计划不同
- **THEN** 同一个 Agent 在核对提交后的原文与修订后同步本次新建资料，使「已发生变化」能定位到写出的情节，「计划」与当前安排一致。分别核对两条伏笔的回收证据，尚未回收的一条继续标为计划。正文、大纲及必要同步均实际落盘后，该 Run 才显示完成

#### Scenario: A sync conflict leaves an explicit remaining item

- **WHEN** 本次正文及大纲已保存，但同步目标属于此前的作品资料、原文证据无法核验、资料或来源版本已变更，或作者缩小了范围
- **THEN** 工具拒绝越界或过期的同步并给出原因。仍属于范围的必要同步保持待处理，已提交正文、大纲和有效资料保留。对本轮明确承接的同会话方案或待办，继续时按现稿与回执只处理有效缺项

#### Scenario: A later insertion conflicts after another one was saved

- **WHEN** 已成功插入一处，另一处锚点变更或不再唯一，或者主 Agent 试图重发已成功的插入
- **THEN** 不写冲突或重复段落、不用整章替换绕过检查；保留已成功落盘的部分，报告其余缺口。更新现稿中确实可用的另一处位置后仍可在有效范围内继续

#### Scenario: An object carries an antagonist through new scenes without rewriting old paragraphs

- **WHEN** 十章已有正文，作者要求新增一个蕴含反派意识且关联至少三位既有人物的物品，在前中期出现线索、后期实际登场；作者允许但未要求加章
- **THEN** 主 Agent 按本轮安排创建使用至少三个不同人物稳定 ID 的物品及相关伏笔，用当前唯一锚点插入已有章的新场景，并按需提交对应大纲。实际正文呈现线索和登场，不把仅有计划算作落盘，也不把未兑现伏笔报为已回收。未选择新增章节时目录仍是十章；插入处两侧旧正文和无关章节不变

#### Scenario: A committed scene and a separate scope make new-note sync executable

- **WHEN** 同一 Run 的资料创建、关联场景提交和当前修订可核验，实际写出的轨迹取代了计划，且本轮范围核对允许该受限同步
- **THEN** 主 Agent 用登记所指的 `book_generate_assets(update)` 只提交相关资料状态和已被实际剧情取代的计划，不必先试精确补丁；保留关系、稳定设定、无关段落与仍有效的未兑现计划。有效同步回执能核对当前稿件，重复请求不重复写入。登记后改版或缺实际场景证据的对照零提交，仍有必要的同步继续列为待办

#### Scenario: A pending item is not an open update

- **WHEN** 一条资料只有 `assetPending: true`，没有独立获准的可执行动作；对照资料另有开放式说明修改授权且不属于本轮受限同步目标
- **THEN** 前者不写入或生成，保持待办；后者在当前读稿与原有候选审校合格后方可从开放式更新提交，不能用开放更新登记冒充场景同步

### Requirement: Advance a narrowed writing task one verified unit at a time

主 Agent 进入已授权工作的逐项恢复后 SHALL 使用当前 Run 通过 `BookTaskScope` 登记并仍有效的写作范围（含直接请求、明确引用同会话方案或续办待办）。整书小步须有本轮有效整书范围和仍有效的已派发整书指南；仅送达指南或存在历史目标 MUST NOT 产生整书候选，也不使已登记的普通局部候选失去资格。候选下一步 SHALL 依据有效范围中的剩余目标、最新现稿版本、真实提交回执及必要同步来确定；目录或大纲提交不替代正文证据，登记的文档 ID 不替代读稿证据。若缺少必要证据，SHALL 仅提供与该未完成目标直接相关的一个定向读取，不反复读取同一有效版本，也不猜写入参数。本轮整书范围已登记且指南已送达但目标尚未激活时，允许通过现有工具作必要的定向核查或激活完整目标；不得从半截模型响应猜测章节、生成授权或拆成多个整书目标。逐项处理 SHALL 一次只放行一个可独立核对的必要读取、登记、写入或同步动作；工具参数的估算长度 SHALL 不超过当次有效输出额度的 `1/8`（向下取整），不得裁截参数来通过。禁止多工具大批次、在单个调用中合并多个可独立完成的目标、无关重读、重复已完成的写入或绕过原有章序、版本、锚点和关联校验。需要一起提交的同章改动仍按现有工具原子边界完成。重复明确触限且仍有更小的必要动作时，SHALL 按主 Agent 的有界恢复规则推进。真实进展来自有效的必要取材、范围登记、所需整书指引的首次实际送达、可恢复的写作断点或实际提交，并可用于推进下一动作。重复请求同一版本的相同资料或重放旧写入不构成新进展。不得通过删减范围、跳过必要产物或把摘要当作正文交付来消除触限。

范围尚未登记或整书指引尚待送达时，Harness 的控制阶段恢复只推进所需的检索、加载、送达或既有范围登记。主 Agent SHALL 从本轮作者指令判断继续哪项工作。当前范围、适用指引与目标实际生效后，才可按本要求处理已授权的写作动作。局部已登记工作仍按其自身条件继续。

#### Scenario: Preserve the full goal when making a smaller whole-book step

- **WHEN** 《蝙蝠侠》式整书任务已通过本轮范围登记并收到指南，主 Agent 触限且有一个可核对的基础或待写步骤
- **THEN** 可用现有工具先核查、激活完整目标或完成单项缺失目标，随后按现稿继续；不重开整书、不重写已有章节、也不把一个小步骤成功当作整书完成

#### Scenario: Finish the next confirmed edit without replaying earlier commits

- **WHEN** 海贼王式跨章方案已被作者采纳并通过正式任务范围登记，至少一处修改实际落盘，后续主 Agent 大批次触限
- **THEN** 续接根据现稿、原确认范围和回执只处理一个未完成目标，例如一次受核验的同章插入或资产同步；首处现稿与有效回执不重做，后续仍有待处理的范围完整保留

#### Scenario: Stop when a smaller action cannot make verified progress

- **WHEN** 模型在逐项状态下仍返回多动作大批次、超出参数额度的单个动作、猜测未知目标、只声称完成、重复无变化的步骤，或下一步不能在原有工具边界下安全拆分
- **THEN** 不执行不合格批次、不继续无进展的自动请求；保留既有成果，在同一会话说明已保存和未完成的部分，只在全部适用的整书与局部交付均核对通过时报告全部完成

#### Scenario: Finish one pending asset sync or read the specific evidence needed

- **WHEN** 黄灯侠式增补已提交部分正文和大纲，后续 Run 已登记剩余资料同步；主 Agent 为此输出工具调用时明确触限
- **THEN** 有当前版本证据时，允许 Agent 通过现有工具只更新一条待同步资料；缺必要证据时，先用现有工具定向读所需文档或片段，然后依据结果逐项处理。既有正文、大纲和已满足的资料不重写；其余待办保留，只有实际提交或读回证明确实满足后才计为完成

#### Scenario: A delivered guide does not displace narrowed local work

- **WHEN** 本轮只登记了可继续的局部工作，Agent 实际收到整书指南，之后主请求显式输出触限
- **THEN** 仍按局部现稿、回执和既有规则计算可继续的一项；不提示激活整书，不因指南替换原预算或丢掉已登记的剩余项

### Requirement: Validate generated insertions before committing prose

任何局部正文 `insert` SHALL 在接收完整候选后、提交前校验候选。系统只自动剥离可以确定为紧邻旧段回声的首尾完整段落；对限定范围内复制邻段的句段、候选内部的明显连续重复，以及明确混入正文的工作说明或稿外章次回指，SHALL 给出可定位的质量问题。边界比对 SHALL 识别候选开头或结尾与紧邻旧正文的明显连续前后缀重叠，包括旧段开头被复述、短完整句连同下一句的一部分被复述且标点将其合并进新句；不能仅依赖相等的完整句、完整段落或调低全局长度门槛。单凭短词、寻常重复或在剧情内部引用章节编号 MUST NOT 删改正文。校验只作用于候选，锚点外原文与范围外文档 MUST NOT 因此改变。

工具 SHALL 对被拒候选最多定向更正生成一次，并在更正前重新核验取消、锚点和目标及来源版本；更正候选须通过同一完整性和质量检查。输出触限、中止或有版本冲突时 MUST NOT 走质量重试。同一 Run 不得用原样重发突破预算；一个失败位置不得阻止另一个仍合法的位置。最终拒绝 SHALL 返回给同一个主 Agent，且本处正文、随附大纲与同步进度均不写入；其他已经提交的工作保留。

#### Scenario: One successful insertion request would otherwise duplicate an old sentence

- **WHEN** 增补模型把相邻旧段的一长句抄入候选内部，或在同一候选内连续写了两遍同一完整句段，而不是重复提交同一个锚点
- **THEN** 首个候选未写入；版本不变且修正通过时，只提交一次新段和随附大纲，旧正文两侧与其他章节保持不变；匹配判断不因 CRLF 或轻微标点、空白差异而漏掉此类复制

#### Scenario: A short sentence and the next partial sentence echo the adjacent paragraph

- **WHEN** 候选复述上一个正文段开头的一句短句和下一句前半段，并把旧文的句号换成逗号后接全新的动作；重复文本持续出现在唯一一次修正后的候选中
- **THEN** 两次候选均在提交前因边界回声被拒绝；该处正文和随附大纲版本不变，不生成有效插入回执或同步进度，其他合法位置仍可继续

#### Scenario: Work notes or persistent echo never advance the outline

- **WHEN** 首个候选含稿外回指（如「把第五章那笔……」）或重复，更正后仍含质量问题、只剩回声，或更正期间作者保存了新版本
- **THEN** 没有脏候选写入、没有本处大纲或同步进度变更，未保存预览被清除；工具分别报告质量或版本原因，不再重生成、不回落到整章重写，其他已提交位置保留

#### Scenario: Natural overlap and diegetic references survive

- **WHEN** 合格候选有短对白反复、共享少量词汇、角色在翻阅书内文件时提到「第五章」，可另外带可确定的首尾邻段回声
- **THEN** 去掉确定的首尾回声后仅保存新增内容，合格词句保留，无须再次调用模型，原有正文没有全局清理或换行重排

### Requirement: Apply explicitly scoped local edits to chapter prose

绑定小说的 Harness SHALL 支持当前作者明确要求的正文定点修订。同一主 Agent SHALL 能从当前作品定向取得目标章的当前修订及短原文，调用专用局部正文工具一次修改一章的少量片段。目标章和改动范围 SHALL 从本轮作者指令确定，可以由其对同作品、同会话已有方案或待办的明确指代确定。模型参数、计划、工具结果和历史均不能独立授予写权限。仅讨论、禁止改稿、只要求续写或插入、仅确认不含修订的增补或普通目录会话时 MUST NOT 以此执行修订。通用资料工具仍不得覆盖正文，整章重写仍须明确的本轮重写授权。

工具 SHALL 以本 Run 读取过的目标修订为前提，在同一现稿上校验每个非空旧文恰好命中一次，片段互不交叠且合计不超出局部修改范围；增补本身不授予改动旧稿的权限；对旧稿定点修订须另有本轮有效的修订范围，已提交插入片段的回声清理仅适用独立的同 Run 规则。所有项通过后才通过共享工作区路径一次提交，重新核对目标及实际所用来源的版本和取消状态。缺失、歧义、超范围、无修改、冲突或取消不得写入这一批任何片段；不得以多次拆分拟装整章替换。目标片段外正文、章节元数据、其他章和相关资料保持不变。结果 SHALL 给出可定位的拒绝原因，或实际提交身份与新版本，不回传整章正文或将无写入记为成功修改。

同一 Run 中，Agent 重新读取更新后的现稿版本后，工具 SHALL 允许继续提交符合局部范围的修订，MUST NOT 仅因同章已有成功补丁而拒绝，也不要求作者再次确认。对于搬移等相互依赖的局部改动，在可用一个合格批次表示时 SHALL 支持将删除与补入一起保存；确需分步时，须分别核对各子目标，不得将只提交其一计为整个搬移完成。

对于本轮经 `BookTaskScope` 登记且使用既有语义审校的正文补丁，审校 SHALL 仅核对登记范围和实际候选，不得另行授予写权限。请求正常完成且未取消时，只有恰好一个 `submit_chapter_patch_review` 工具调用、参数符合既有 schema 且 `allowed: true` 才能进入提交检查；附带可见文字 MUST NOT 单独推翻合法裁决，也不构成授权、稿件内容或发给主 Agent 的解释。合法 `allowed: false` SHALL 拒绝；缺少裁决、额外工具调用、非法裁决、超时、中断或取消 MUST NOT 提交。拒绝后只能收窄到可独立核对的已登记项，MUST NOT 自动重试同一候选或拆开必须一起提交的动作。确定性精确比对、同 Run 新稿事实勘误及插入回声清理的规则不变。

#### Scenario: Correct only the author's specified passage in an existing chapter

- **WHEN** 作者明确要求定点改第十章的一句话，主 Agent 定向读取当前版并给出唯一匹配的短原文与替换文本
- **THEN** 不用整章重写或再次确认，只提交第十章指定片段；章节字段、其他正文和相关大纲与资料不变，回执能核对新版本并触发正常变更通知

#### Scenario: Reject an invalid batch or concurrent change without a partial patch

- **WHEN** 一批修订中有一个旧文多义、找不到、范围交叠或越界，或者作者在读稿与提交之间保存了更新版
- **THEN** 整批零提交并返回对应的范围、锚点或版本原因；既不基于更新版自动重放，也不覆盖人工稿件

#### Scenario: Relocate a passage in one validated local batch

- **WHEN** 作者要求把同章对话从旧位置移到新位置，Agent 基于同一修订提交删除旧段和在新锚点补入对话两项编辑
- **THEN** 两项都通过校验才一起生效；若任一处锚点无效或版本冲突，整批不写，不能单独保存删除

#### Scenario: Continue a local edit in the same chapter after rereading

- **WHEN** 同一 Run 已保存第七章一处局部修改，Agent 读到当前新版本后又提交有效的后续局部修订
- **THEN** 后续补丁照常核对当前版本、唯一锚点和局部范围并保存；重发旧版本或失效锚点仍返回实际问题，不会因「本章已改过」拦下合法修改

#### Scenario: An insert-only or read-only request cannot become a patch

- **WHEN** 作者只确认在指定锚点加一段，或只要求检查第十章的问题，模型仍通过普通定点工具提出替换已存章节中的一句
- **THEN** 拒绝未授权修订；具备有效锚点和范围的原增补能力仍可用，未授权的局部或整章覆盖均不发生

#### Scenario: An approved scoped patch can carry ancillary text

- **WHEN** 主 Agent 提交已登记范围内的当前修订补丁，既有审校正常返回唯一合法的 `allowed: true`，回复同时带有非空可见文字
- **THEN** 继续原有提交检查，合格补丁原子提交并给出实际新修订；附带文字不进入稿件、工具返回或诊断正文

#### Scenario: Prose cannot rescue a denied or unusable verdict

- **WHEN** 已登记的补丁审校明确否决，或返回零个、多个、错误工具／参数的裁决，或请求未正常完成；对照候选为无文字的明确否决
- **THEN** 无论可见文字写了什么，整批零提交；关联诊断可区分否决、无效裁决和未完成，必须一起提交的改动不得部分写入

### Requirement: Shorten one paragraph gap within a scoped chapter patch

已有本 Run 的有效 `chapter.patch` 登记、且存在已登记子目标时匹配其 `part`，`book_patch_chapter` SHALL 支持只收尾一处由当前作者要求或明确承接的段间空白。主 Agent SHALL 能以当前章节修订、前段末尾和后段开头的精确单行短文、目标为一个空行来表达，不必提供原分隔符或替换正文。该动作一次只处理一处，不得和普通文字修订或新稿事实勘误的来源章证据混用。需要同时提交的改动仍使用原有精确补丁批次，不得为了使用此动作而拆开。

工具 SHALL 在同一稿件修订上仅定位一对直接相邻的顶层 Markdown 正文段落。两侧锚点、整个分隔符 SHALL 属于本 Run 已实际派发给主 Agent 的同修订原文范围。展开后的短原文仍须恰好命中一次并满足既有局部补丁限制。只将定位后的、至少 3 个连续 LF 的纯分隔符缩为 2 个 LF；不得改动段落内容、其他空白、章节字段或其他文档。目标分隔符含 CR、空格或制表符时不得修改（包括 CRLF 和混合行尾）；不得做模糊匹配或全章归一化。

展开后的实际补丁 SHALL 走现有 `submit_chapter_patch_review` 裁决及共享工作区提交流程，不跳过审校、不新增审校或审批。既有授权、修订、取消、原子提交和通知规则不变。明确否决或不可用裁决 MUST NOT 提交，也不得自动重试同一候选。成功结果 SHALL 以实际提交回执及新修订为准；定位、读取或范围失败 SHALL 提供可定位原因，不泄露稿件到日志。无实际变更时不得返回已修订或作为一次提交记账；已满足项可按既有读回证据核对。

#### Scenario: Save one exact paragraph separator during a same-session follow-up

- **WHEN** 作者明确承接同会话的一处段间空白待办，主 Agent 已登记对应目标和子目标、回读同一现稿修订，工具通过锚点确定唯一位置，该处有 6 个 LF，既有审校批准实际补丁
- **THEN** 一次提交只删除该处的 4 个 LF，两侧文字、同章另一处空白、章节字段和其他文档不变；工具回执的新修订与磁盘一致，正常发出变更通知

#### Scenario: Refuse to infer a location or expand the edit

- **WHEN** 两侧短文未唯一定位同一对相邻正文段落（包括分别出现在间隔不同的两对段落），或目标实际位于嵌套块、代码块、含横向空白或 CR 的分隔中，或调用把段间动作混入普通补丁批次
- **THEN** 该调用零提交，返回对应参数、锚点或范围原因；不按空行数猜位置，不改写其他空白，也不提交批次的一部分

#### Scenario: Require the existing scope and delivered revisioned source

- **WHEN** 主 Agent 没有当前 `chapter.patch` 权限、使用不匹配的 `part`、只获得预览／有缺口的原文页，或当前章节修订已变化
- **THEN** 不把定位本身当授权或已读，不提交；按既有原因反馈，不使用旧读稿记录对新版本自动重放

#### Scenario: Preserve the existing veto, conflict and cancellation behavior

- **WHEN** 一个合格的段间补丁被现有审校明确否决或未得到可用裁决，或在审校期间作者保存了更新版、或尚未提交时 Run 取消
- **THEN** 补丁无提交，现稿不被覆盖，不追加审校重试，不把正常结束当作写入或任务完成

#### Scenario: An already-correct paragraph gap does not create a write

- **WHEN** 已定位并读回的段间分隔已经是 2 个 LF
- **THEN** 反馈该处无需改动，文件和修订不变，工具回执的提交数为 0，不计为成功修改

### Requirement: Clean a proven echo only inside a same-run committed insertion

提交前候选验收仍是主路径。发现已落盘的相邻旧文回声时，绑定小说的 Harness SHALL 允许在同一活动 Run 的有效增补范围内，按实际成功的插入回执清理本 Run 写入的新增片段，无须另取普通定点修订授权。后端 SHALL 核验作品、会话、Run、活动位置、实际提交、新增片段范围和摘要、当前章修订及作者限制；有随附大纲时还须该次大纲提交成功。旧 Run、跨会话、重启、失效版本、作者禁止及已消费的回执 MUST NOT 授权隐式清理。仅讨论、无效或无实际提交回执不得写入。普通 `book_patch_chapter` 和整章重写授权不变。

后端 SHALL 独立验证相邻旧正文确实构成回声，确定新增片段首尾唯一、安全的原文删除范围，只删该范围内的连续重复文本及属于它的分隔标点或空白。必须保留非空新增内容和剩余内容的原样字节；MUST NOT 允许调用者提供任意范围或替换正文，也不得改原稿、其他插入片段、章节字段、大纲和其他资料。无法证明边界安全、范围不符、版本冲突、取消或重放时 SHALL 不写，结果将可定位原因交还同一主 Agent。

写入 SHALL 复用共享版本校验和写入通知，以真实新修订记录清理和片段索引，不重复计算插入进度。关联资料使用该片段时 SHALL 核对同步证据是否仍能在保留内容中定位：不受影响且版本可核验的证据可更新其核验依据；需要重新同步的受影响项目须保留为待同步，仍按既有授权执行；无权维持同步一致性则拒写。不将旧回执算作新版本的同步成功。可见结果 SHALL 区分原增补提交、实际清理提交、清理失败和待同步，不把总进度数字当作已清理证明。

#### Scenario: The same run can remove only the duplicate opening of a committed passage

- **WHEN** 一个已实际落盘的插入片段开头复述了邻段的短句及下一分句，且该片段在本 Run 的活动增补范围内，当前章修订与有效插入回执相同
- **THEN** 清理可在同一 Run 删除新增片段中的回声并保留新动作开头，不要求用户重写或授权普通补丁；旧段及范围外的正文、章节字段、大纲、其他资料不动，回执与实盘版本一致，重放不产生新写入

#### Scenario: A protected or stale insertion cannot be cleaned with insertion authority

- **WHEN** 清理拟触及锚点旧文，安全删除边界不唯一，回执来自另一 Run、正文随后改版、插入仅部分提交，或作者明确禁止修订
- **THEN** 后端按对应原因拒绝且零提交，不猜偏移、不回落为普通补丁或整章重写，保留已保存内容

#### Scenario: Never carry affected synchronization forward on a stale passage revision

- **WHEN** 某已同步资料引用被清理片段，或同章其他有效插入的记录因删除发生位移
- **THEN** 仅在版本和来源可核对时更新片段定位及不受影响的证据；受影响且仍获授权的资料保持待同步，重新核验后才计入完成；无权维持一致性时不写清理，不能假称已同步

### Requirement: Fact-only correction of newly drafted chapters in the same run

正常整书 Run 在汇报前 SHALL 可按需使用正文定点工具对本 Run 的新稿做事实勘误，不要求作者重新授权整章重写。后端 SHALL 核验：章在登记目标中、Run 开始时无正文、确由该 Run 从空白首次写入且有实际提交回执、当前修订仍等于该次提交、作者未禁止修订。复用的已有稿、另一个 Run 保存的稿、被人工或外部修改的稿 MUST NOT 获得该隐式权限。重启、跨会话或续跑只能在各自有效范围内重新判定，输出触限恢复不得扩大权限。

每项自修 SHALL 用本 Run 实际读取并核实的早先已保存章节证据，校验对应同一事件的明确矛盾及替代文本无新增无据剧情；提交时再次保护证据版本。证据缺失、含糊、不一致、过期或无法核验 MUST NOT 自动改。系统不强制对每章进行额外审校，不把补写结局或新情节当勘误。主 Agent SHALL 以实际回执区分「章已保存」「勘误已提交」与「问题待定」，并保持既有整书完成度统计与目标范围。

#### Scenario: Fix a late draft's conflicting reference without rewriting the book

- **WHEN** 本 Run 从空白写成第十章并发现该章把第八章已有明确场景中的液体伤害写成玻璃划伤，同一章还缺少不可从现稿核实的脱身经过
- **THEN** 在证据与修订均有效时只纠正第十章的伤因片段，其他九章、证据源与第十章其他内容保持不变；脱身经过仍待定，不因已保存十章而声称完成了这一项修订

#### Scenario: Do not claim authority from a resumed or modified draft

- **WHEN** 整书 Run 复用了已有第十章、同会话的后续 Run 只续写缺项，或作者已修改本 Run 保存过的第十章，模型给出有效或看似有效的勘误证据
- **THEN** 没有当前作者的独立定点授权就不写原稿，返回授权或版本原因；证据不扩大权限，目录和原有已保存进度不变

### Requirement: The complete Yellow Lantern desktop writing and follow-up flow is verifiable

该 change 的最终验收 SHALL 在隔离测试库中用实际模型供应商，通过应用接口或虚拟浏览器/渲染器调用正常 Harness 入口，验证同一产品链路；验收 MUST NOT 使用 Computer Use 或桌面鼠标键盘自动化。若测试库已有名为「黄灯侠」的测试小说，先删除该测试作品并新建同名小说，简介为「基于DC漫画七灯军团里的黄灯来写的故事」。清场不作用于测试库之外的作品，也不是 Harness 任务的步骤。成功 MUST 以实际稿件、资料、版本及回执为依据，不以脚本指定写作动作、假模型、模型总结或满进度代替真实验收。

#### Scenario: Create ten chapters, directly add a related antagonist, and resolve remaining items if present

- **WHEN** 在新建「黄灯侠」的 Harness 用作者消息要求根据设定编写十章（每章约 50 字的微型正文，基线仅 3 个人物主体和 1 条有埋设与回收的伏笔；仅缩小验收数据，不更改产品行为），正常等待该 Run 完成整书；若触限或中断，可在同会话发送「继续」或同义指令核对并补齐，不在无进展时无限重试。整书实际完成后在同会话发「增加一个跟2个以上人物主体有关联的反派吧，然后剧情中期增加一些该反派的线索，到了后期才抛头露面。你看看要怎么改，想好之后直接改就行，不需要找我确认」；若有未清理事项或其他实际遗留，再在同会话发「解决未清理的问题」或同义指令
- **THEN** 磁盘有十章非空正文、有效大纲和必要资料。正常流程不依赖补发「继续」；如发生中断并续写，须另记录续写路径，检查原目标承接、已保存章节未重写及实际写章预算，不以标准档偶然推进替代修复验收。增补无需再次确认，首轮模型请求前不自动猜章或召回注入作品记忆，反派与至少两个不同的已有主体有效关联，实际中期线索和后期首次登场符合本书剧情，大纲和资料与实际提交一致，计划回收不冒充已发生。原章 ID、顺序和未获授权内容保持不变。若执行续办，核对原有待办中仍有效的事项均真实解决或现稿已满足，不重复提交或扩大范围；遗留问题仍在则不通过。没有遗留时，该真实供应商用例的第三轮不适用，但受控回归 SHALL 覆盖有待办并实际完成写入的第三轮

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

- **WHEN** 现有资料更新动作仍要求阅读当前大纲及故事资料，有短资料、超长资料和未读页
- **THEN** 主 Agent 可以显式分页取得完整的短资料，并按 ID 分段取得长资料，未读项仍可定位；目录、部分页或结果引用不被承认为完整阅读，现有写入前提及实际落盘核对不变

### Requirement: Count only dispatched manuscript ranges as read evidence

对依赖主 Agent 已读原文的既有工具行为，Harness SHALL 仅把实际交给本 Run 主 Agent 请求传输层的同文档、同修订原文范围记为其已读。准备但未派发的页、预算隐藏部分、搜索预览、目录或历史引用不能补记为正文；已有合法的目录与修订元数据用途不受影响。后续投影压缩不撤回先前已派发的同版范围，也不把旧版范围转记为新版。本要求不替代现有 `BookTaskScope`、唯一锚点、修订一致性、提交与取消检查，也不授予任何新的写入权限。

子任务仅把定位引用和发现交给主 Agent，不共享主工具的已读记录。已定位的书稿片段出处 SHALL 携带文档类型、ID、修订和范围；不能定位时标出未查项，不虚构来源。子任务已读或报告里的引文 MUST NOT 自动成为主 Agent 的原文证据、授权登记或写入回执。涉及既有原文前提时，主 Agent SHALL 按现有只读工具和规则取得所用证据；已经实际派发给主 Agent 且未变化的同版原文不必重读。引用修订变化时重新定位所用出处，不把不同修订拼成同一版，也不因单一引用过期重读整书。

#### Scenario: A reduced or undispatched page does not cover a patch anchor

- **WHEN** 定点原文在工具内部已读出，但相应片段没有进入实际出站请求，或当轮在派发前取消
- **THEN** 仅引用、预览及被省略部分都不满足该短原文的既有已读前提；有权限的同版局部写入仍可通过定向补读推进，不自动执行或登记修改

#### Scenario: Already delivered evidence is not lost when history is reduced

- **WHEN** 本 Run 已发送范围内的同版原文，之后其历史工具结果退为引用；另一变体中磁盘版本已更改
- **THEN** 同版且能准确引用的短原文仍满足既有已读前提，不强制重读；旧证据不覆盖更新版本，冲突时由现有规则要求定位当前原文并保持未授权内容不变

#### Scenario: A delegated report locates an anchor without satisfying the parent's read prerequisite

- **WHEN** 一个子任务回读章节锚点并报告出处，主 Agent 取得报告但尚未通过自己的读取获得该范围；对照变体中引用修订已变化
- **THEN** 报告不满足原文前提，也不登记范围；父 Agent 按需定向读当前版本的相关出处后，才能按既有授权、范围和提交规则使用。查证同版时以引用修订为准，不混用旧页和新页，不因此强制重读无关资料或修改未经授权的内容

### Requirement: Reuse verified whole-book progress after a regular agent timeout

进入整书主 Agent 的有界超时续接时，下一动作 SHALL 从当前有效整书范围、完整目标、最新现稿、实际送达证据和确认过的提交回执选择，并沿用既有整书逐项规划与执行要求。活跃目标下 SHALL 只推进尚未完成的一项必要动作；若尚未激活，SHALL 只提供现有逐项规则支持的定向核查或原完整目标的激活动作。已提交且仍有效的文档、已有正文及目标中不需重做的目录 MUST NOT 重复写入。目标范围、章序、版本、锚点、取消和实际提交核对保持不变。只凭目录或大纲不算已有正文，单步成功不算整书完成。

#### Scenario: Resume from a saved outline and partial catalog

- **WHEN** 一次整书 Run 已保存大纲和部分章节目录，随后的主 Agent 请求超时，而完整目标尚未交付
- **THEN** 合资格续接复用现稿与回执，按最新进度选一个未完成动作；不重新建书、不覆写已保存成果、不改变总章数，且不把已保存的目录项计为完成正文

#### Scenario: Keep delivered read evidence after proactive history reduction

- **WHEN** 常规整书请求瘦身移除了旧完整往返，而下一动作仍依赖已读同版范围，或目标文件已被作者改为新版本
- **THEN** 已经送达的同版阅读事实继续有效，只有当前动作必要的原文和证据仍随请求保留或按原有工具规则定向读取；旧版、压缩摘要、搜索结果和未送达的页不得充当新版已读依据或写入授权

### Requirement: Start an explicit whole-book continuation from the saved session goal

同一作品、同一会话有可续接的未完成整书目标时，Harness SHALL 把根据保存状态得到的 `novel.resume` 候选及有关作者证据优先交给同一主 Agent。明确承接原目标的简短自然语言及同义表达 SHALL 支持续跑，不要求固定用语、工具名或重述原任务。主 Agent SHALL 依据本轮指令和会话语境判断候选适用性；当指向明确时，先发起原目标的登记和核验。Harness SHALL 提供无参数的已保存目标选择，选中后将宿主保存的候选交给现有 `book_task_scope` 登记逻辑，不通过再次分页翻读大纲或盘点目录推断任务范围。保存目标本身、候选、旧助手声称及指南 MUST NOT 视为当前写入授权，也不自动替代同一主 Agent 的意图判断。

登记通过后 SHALL 沿用既有指南送达与激活步骤，按最新现稿和回执推进，不缩小原目标、不重做有效成果。作者只读、只讨论、只续办局部事项，或存在不能消解的竞争目标、没有同书可用目标或核验拒绝时，MUST NOT 自动登记或激活旧整书目标，亦不得用逐章写入绕过整书状态。确实需要澄清时 SHALL 指出所缺的指代，不要求已明确的作者再确认。

#### Scenario: Continue without reconstructing an already recorded whole-book goal

- **WHEN** 同一会话从一项中断且仍未完成的整书任务恢复，原目标与大纲已保存，作者发出「继续」或同义指令，语境没有竞争待办且现有范围核验通过
- **THEN** 在不为登记再分页回读大纲的情况下成功登记 `novel.resume`；随后实际送达整书指南、激活原目标并按适用的 `long-writing` 与 600 秒策略派发，推进一项未完成动作并保留原大纲和目标范围

#### Scenario: Saved whole-book history does not take over an unrelated request

- **WHEN** 作者只要求检查大纲、明确续办局部事项、无法消解「继续」究竟指整书还是竞争待办，或既有核验拒绝候选
- **THEN** 依据本轮指令沿用原只读或局部路径，或指出待澄清／被拒的实际原因；不凭旧目标执行整书写入或使用其长写预算
