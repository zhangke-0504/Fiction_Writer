## MODIFIED Requirements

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

### Requirement: Scope delegated planning questions by the facts needed in the draft

对大纲、主体或伏笔确需多路官方取材的场景，`generate-novel` 与规划派工字段说明 SHALL 引导主 Agent 通过现有派工信息说明用途、目标版本、各点所需事实及可省略的背景扩展。指引 SHALL 允许不同点分别答复、先交或明确未证，不把搜集更多例子当作完成条件。指引 MUST NOT 缩减作者要求、强制分工、要求独立资料等齐调查才保存、增加必填参数或改变独立材料的写入条件。

#### Scenario: Describe the intended use and exclude only optional expansion

- **WHEN** 某主体卡只需指定版本的使用次数和重置条件，另有一项独立的官方取材问题
- **THEN** 派工示例能以现有 `use`、`sourceScope`、`required[].need` 和 `deliverable` 表明两项必要条件和独立交付方式，无需遍历历代持有者或把同题不同网址拆成任务；若作者也要求核实持有者，该要求仍保留

#### Scenario: Keep supported facts usable while another point is unresolved

- **WHEN** 主 Agent 已收到足以支撑某项成稿事实的同版短摘，另一点尚缺必要条件或只有错版线索
- **THEN** 指引允许核对并复用前者，只对确实影响成稿的缺口定向补查或说明未证，不要求子任务先统一交终稿、主 Agent 重抓充分来源或等齐所有点才保存独立材料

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

## ADDED Requirements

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
