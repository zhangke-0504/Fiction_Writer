## MODIFIED Requirements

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

### Requirement: Streamed chapter failures are distinguishable and non-committable

写章工具 SHALL 在收到协议认可的完整正文结果并通过取消、版本和写入校验之后才提交。供应商明确输出触限、缺少有效终止的流及 Writer 本地篇幅保护 SHALL 分别处理。中断或触限响应中的部分预览 MUST NOT 进入已完成片段或正式正文，也不得计入完成。暂态不完整流只有在未取消、当前生成单元未写入且版本前提仍成立时，才允许在同一 Run 对该单元自动重试一次。

对 `draft`、`append` 和明确授权的 `replace`，写章工具 SHALL 支持用单个完整请求交付普通章节，并能按场景或情节段落分次生成与拼合长章。整章或章内请求明确触限时，有可拆分的未完成工作就 SHALL 在同一活动 Run 中重排更小的生成单元并自动继续。每次重新派发须改变未完成单元的范围，且保留原定交付和作者约束。每次新增正文请求 SHALL 使用适用的本书资料、当前情节目标、所需的衔接与此前已完整生成片段的相关尾部。各请求用到的正文和资料 SHALL 继续受原有来源修订与情节披露限制保护。私有片段用于同一章的内部衔接，跨章已发生事实 SHALL 来自已提交的正文。

整书正文请求 SHALL 以适用于正文的有界流时限区分启动、空闲和总时限。响应头后的明确本地流时限终止 SHALL 保留 `timeout` 分类，可通过同一活跃 Run 缩小当前未完成段落继续，前提是该单元尚可拆分、有效范围和来源修订仍成立且作者未取消。使用段落目标匹配的实际额度，保留已有完整片段；最小单元仍受阻时记录实际原因并保留断点。未完整终止的候选不得进入正文或完整片段。

通过正常终止取得的完整片段 SHALL 能成为可恢复断点。正式章稿一旦完成 SHALL 经现有提交流程一次交付，`append` 只增补原正文，`replace` 仅在明确授权的目标章生效。普通 `draft` 保留不覆盖已有正文的规则。`insert` 的局部篇幅、既有锚点、候选校验及相关提交流程继续适用。取消、冲突或拆到无法继续时 SHALL 定位章节和剩余部分，保存可用断点和已提交成果。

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

### Requirement: Durable progress and explicit continuation

整书运行与分段写章 SHALL 维护已约定目标、当前工作位置、基于实际产物的完成进度及可用的完整片段断点。可以自动恢复的输出触限 SHALL 在当前活动 Run 内继续执行。失败、取消、应用退出或 worker 重启 SHALL 保留已提交产物和已有可用断点。应用或 worker 启动与会话打开本身不重新派发写作请求。作者停止或执行环境重启后，用户 SHALL 能在同一 Session 通过自然语言明确继续。

续写 SHALL 先核对当前 Markdown、作者范围、适用来源修订和实际提交。工具 SHALL 从仍有效的断点继续缺失部分，或在可重新取材的情况下重做过期片段。缺少必要资料或发生无法解决的版本或授权冲突时 SHALL 定位问题。正式提交与进度更新之间发生中断时 SHALL 对照现稿与提交记录恢复实际状态，已生效的写入只记一次。没有新创作方向时 SHALL 沿用原写作指令，有明确的新指令时以新要求为准。参考文件仅用于当次请求，不随续写信息复制。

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
