# AI Manuscript Edit Review Specification

## Purpose

规范小说编辑区和 Harness 的待审改动。作者可以在运行中定位、保留或撤回已提交的 AI 正文改动，并在切换页面或重启后继续查看未处理的改动。

## Requirements

### Requirement: Attribute committed AI body changes to a review run

Writer SHALL 按作品 ID、Session ID 和 Run ID 记录可审阅的 AI 正文改动。审阅涵盖全书大纲、主体说明、伏笔说明和章节正文中已经存在的文档，以及 AI 实际新建主体或伏笔时随卡片提交的非空说明。首次说明 SHALL 以空正文为基线显示为新增。审阅项 SHALL 来自绑定到该作品且可归属于明确 Run 的 Writer 受管写入，包括经受管文档路径提交的通用文件写入或编辑。审阅 SHALL 以实际提交及可核对的正文和修订为依据。文档创建、删除、独立属性变更、未提交的流式预览、无实际正文差异、提交失败的部分、作者保存、外部编辑和通用命令造成的文件变化 MUST NOT 单独成为审阅项。缺少可靠提交证据的历史 Run MUST NOT 根据当前文档或会话文字补造首次说明的审阅项。

同一 Run 对同一文档在可证实相邻的连续修订上的实际提交 SHALL 在同一审阅决定边界内合并为净改动，已经自行抵销的改动不显示。修订链断开时，系统 SHALL 保留可独立归属的改动，并标明无法安全定位或撤回的部分。系统 MUST NOT 用整轮开始和结束时的文件差异把中途的作者或外部编辑纳入 AI 改动。

每个 Writer 受管写入批次结算后，系统 SHALL 发布其中已提交的合格改动。已发布的待审改动 SHALL 支持查看、定位、保留和撤回，包括 Run 正在运行时。后续提交 SHALL 更新同一 Run 的审阅内容。Run 部分完成、失败、取消或中断后，已发布且仍待审的改动继续可处理。Writer 工具提交、后续读写及回执 SHALL 继续依据实际文件和修订执行，MUST NOT 等待作者审阅。审阅决策 MUST NOT 改写历史工具回执或 Run 的终态。

#### Scenario: View actual commits before a whole-book run settles

- **WHEN** 一轮整书写作已提交大纲以及新建主体和伏笔的说明，随后一章仍在流式生成，另一章稍后实际提交正文
- **THEN** 作者可在 Run 运行中查看、定位、保留或撤回大纲和两类首次说明的已发布改动。章节正文提交后进入同一轮清单。流式预览不进入清单，后续工具无需等待作者决定

#### Scenario: Review only the committed edits of an interrupted run

- **WHEN** 一个 Run 通过专用工具更新大纲和主体说明，通过受管文件编辑更新章节正文，并在伏笔说明提交失败或仅出现流式预览后结束或中断
- **THEN** 审阅只列出已落盘的三个文档及实际正文改动。已提交内容在审阅前可被同轮后续工具读取，失败部分和预览不会成为改动块

#### Scenario: Preserve authorship across a break in the revision chain

- **WHEN** AI 连续修改同一章并抵销其中一处，作者在其后的两次 AI 提交之间保存自己的一段文字
- **THEN** 连续修订上互相抵销的改动不显示，作者保存的段落不进入审阅，不能安全定位的 AI 改动标为冲突

#### Scenario: Exclude changes outside the review scope

- **WHEN** 同一 Run 只重命名已有主体、创建空章节目录项或仅含属性的卡片、删除文档、用通用命令改写文件，或受管写入没有改变正文
- **THEN** 这些操作不生成待审改动块

#### Scenario: Reopen an older run without an initial-description receipt

- **WHEN** 作者重开旧会话，历史回复提及生成了某个主体或伏笔，但没有可核对的首次说明提交记录
- **THEN** 该 Run 不从当前已有说明补造审阅项，已记录且仍待处理的其他改动可以继续审阅

### Requirement: Keep a document occupied until its pending AI edits settle

已确认提交且仍待审的文档 SHALL 继续为其来源 Session 占用，包括该 Run 已完成、失败、停止或中断时。占用 SHALL 从在途写入连续交接至待审状态；发布延迟不得放行另一 Session 的写入。仍有待审项或相关写入、保留、撤回决定尚在处理时 SHALL 保持占用。成功结清最后一项且相关操作收口后 SHALL 立即释放该文档，与同书其他文档或该 Run 是否结束无关。撤回失败、冲突或部分完成只结算已实际处理的部分。原 Session 的写入 SHALL 无须等待作者决定，仍遵循现有审阅范围及修订核对。

重启 SHALL 从现有审阅记录恢复实际未结清成员的占用，不恢复未完成生成或重放写入、撤回。不根据猜测的提交结果生成占用；旧记录中不同 Session 已在同一文档存在未决改动时，系统 SHALL 拒绝该文档的 Agent 写入直到异会话待审冲突结清，仍允许原有审阅决定，不阻挡其他文档。会话或作品硬删除完成后 SHALL 移除其记录所对应的占用，不把删除审阅记录视为撤回稿件。

#### Scenario: Keep other sessions out while review is pending

- **WHEN** Session 1 提交了可保留或撤回的改动，随后该 Run 停止或结束，或应用重启后恢复该文档的待审记录
- **THEN** Session 2 仍可打开和读取该文档，但写入即时报告该文档正在等待 Session 1 的审阅，已有文件内容和待审归属不变

#### Scenario: Do not release during publication or a review decision

- **WHEN** Session 1 已落盘但审阅尚未发布，或作者的保留、撤回决定仍未处理完，Session 2 尝试修改该文档
- **THEN** Session 2 的写入被拒绝，不会在阶段切换的间隙写入或事后自动执行

#### Scenario: Release only after the final unresolved edit

- **WHEN** 作者只保留文档的部分改动，或撤回失败后该文档仍有待审项，随后成功保留或撤回最后一项
- **THEN** 部分处理时异会话仍不能写，最后一项实际结清且没有相关在途操作后可以按当前修订发起新写入，即使原 Run 仍在处理其他文档

### Requirement: Navigate a run's pending edits across manuscripts

工作区 SHALL 保留作者明确选择的待审 Run。未明确选择时，编辑区 SHALL 根据当前文档查找实际含有该文档待审改动的 Run，先选适用的活跃 Run，否则选该文档最近的待审 Run；不得因同书其他 Run 正在运行而隐藏当前文档的待审改动。关闭 Harness 侧栏、进入会话历史或在侧栏查看其他 Session SHALL 保留当前作品编辑区的审阅能力。

Harness SHALL 在输入框上方显示其所选 Session 的当前待审 Run 和文档清单。在该 Session 可选择较早的待审 Run，默认显示最近一轮仍有待审改动的 Run。作者在侧栏明确选择轮次或定位改动时，工作区 SHALL 同步选择对应的 Run。编辑区和侧栏审阅同一 Run 时 SHALL 同步决策结果。侧栏查看其他 Session 时 SHALL 只显示并处理该 Session 的待审改动。清单、导航、单块决定及批量决定 SHALL 始终绑定明确的作品、Session 和 Run。

从待审清单或左侧导航打开带有所选 Run 待审改动的文档时，工作区 SHALL 直接显示该文档的改动，并在进入时定位到其中首个可安全定位的待审块。已打开文档收到后续提交时 SHALL 原位更新审阅内容，保留当前焦点和阅读位置。纯删除改动 SHALL 在当前正文的对应锚点展示删除前的文字。

编辑区右下角 SHALL 在所选 Run 的所有可定位待审块之间，按稳定的文档及正文顺序跨文档逐块跳转，并显示所选块序号和总块数。右下角的保留和撤回 SHALL 作用于该导航所选块所属的审阅单元。点击文件定位和跳转 SHALL 更新导航所选块，手动滚动或拖动滚动条 SHALL 保留当前导航选择。编辑区右上角的保留和撤回 SHALL 始终作用于当前视口中按正文顺序第一个相交的待审块所属的审阅单元，并随滚动更新。视口中没有待审块时 SHALL 隐藏右上角的单块操作。

从纯预览发起待审定位（包括打开待审文档）时，工作区 SHALL 临时展示可定位的源码视图，并保留用户记忆的 Markdown 模式偏好。定位 SHALL 保留该文档现有未保存草稿。草稿视图无法准确呈现已保存的改动时，SHALL 提供入口在只读的已保存正文中查看该改动。

作者显式选择「预览」时，工作区 SHALL 退出临时源码或已保存正文审阅的显示，按常规 Markdown 预览规则只读渲染当前内容，包括适用的章节流式预览或作者草稿；没有这些内容时渲染当前已保存正文，包括尚未审阅的已提交改动。此规则也适用于「预览」已是记忆偏好时再次点击。编辑区 SHALL 隐藏源码差异和逐块操作，Harness 待审清单仍按原作用域可用。早于此次模式选择的定位即使稍后才就绪，也 MUST NOT 覆盖预览；后台发布或审阅详情刷新 MUST NOT 自动切换视图。作者再次发起定位时 SHALL 仍能临时进入源码审阅。

切回「源码」或「分屏」时，工作区 SHALL 恢复适用的差异标记与逐块操作，保留仍有效的导航选择并遵循既有阅读位置恢复规则，不因切换模式而重新跳转到旧定位。可并排显示时，分屏 SHALL 在源码侧显示审阅差异、在预览侧渲染 Markdown；空间不足时 SHALL 沿用临时源码布局。切换模式本身 MUST NOT 保存或丢弃草稿、写入正文、保留或撤回待审改动，也不得清除待审清单。

当前审阅 Run 结清且当前会话还有其他待审 Run 时，Harness SHALL 保留可用的待审清单和对应作用域。仍待决的冲突 SHALL 保持可见。侧栏所选会话的待审项全部结清后 SHALL 隐藏待审面板及完成反馈。编辑区所选 Run 的待审项结清后 SHALL 隐藏该轮的审阅标记及操作；若当前文档仍有其他 Run 的待审项，按当前文档的选择规则显示该 Run 的适用审阅。正在运行的 Run 结清当前批次后 SHALL 继续接收该轮后续提交，出现新的待审项时 SHALL 恢复适用的审阅清单、标记和操作。

#### Scenario: Review the active novel while viewing another conversation

- **WHEN** 当前小说的 Run 已发布正文改动，作者关闭 Harness 侧栏，从左侧导航打开待审文档，随后进入会话历史或查看同一作品的其他 Session
- **THEN** 编辑区仍显示当前小说正在运行的 Run 的适用审阅标记和操作。若打开其他 Session，侧栏只展示该 Session 自己的待审项。回到 Run 所属 Session 后，侧栏和编辑区共享相同所选 Run 及决定结果

#### Scenario: Open a pending document from the workspace navigation

- **WHEN** 作者在纯预览模式下从左侧导航打开有待审改动的主体、伏笔、大纲或章节，随后收到同一 Run 的后续提交
- **THEN** 文档直接进入临时源码审阅并定位首个可用块。记录的模式偏好及未保存草稿保持原样，后续提交刷新差异时保留焦点及阅读位置

#### Scenario: Preview a manuscript before deciding on its pending edits

- **WHEN** 作者从待审清单定位一处已提交但仍待审的改动，并在临时源码审阅中点击「预览」，再切回「分屏」和「源码」
- **THEN** 纯预览按 Markdown 语义渲染当前正文（包括此次改动中的标题或表格），不显示源码差异或逐块操作，待审清单仍可用
- **AND** 有足够宽度时分屏同时显示源码差异和渲染；源码继续显示差异和逐块操作。仍待审的原选中块保持选中，切换本身不改变待审状态或保存修订

#### Scenario: Keep an explicitly selected preview during asynchronous review updates

- **WHEN** 作者发起定位后，在待审详情就绪前显式点击「预览」，随后旧定位就绪或同一 Run 发布了后续改动
- **THEN** 当前文档继续显示 Markdown 预览，适用的新正文和待审清单按原规则更新，不因旧定位或刷新而跳转
- **AND** 作者随后从清单主动再次定位（包括选择同一处改动），临时源码审阅正常打开；再次点击「预览」无需先保留或撤回

#### Scenario: Preview an unsaved draft while the saved manuscript has pending edits

- **WHEN** 作者正在只读审阅已保存正文，同一文档另有未保存草稿，然后点击「预览」
- **THEN** 预览渲染草稿，不能保存正文，不把已保存正文的差异标到草稿；草稿、已保存修订和待审改动保持不变
- **AND** 返回源码或分屏后，作者仍能在已保存正文中查看和处理可定位的改动，草稿仍保留且沿用既有冲突处理

#### Scenario: Navigate across files independently of manual scrolling

- **WHEN** 所选 Run 的第一份文档有两个已发布的待审块，第二份有一个。作者从清单定位第一份的首个块，再手动滚到第二个块
- **THEN** 右上角操作指向视口里的第二个块，右下角仍选中第一个块并显示其序号。作者点击向下跳转时，导航先选择第二个块，再进入第二份的首个块，右下角的操作随导航选择更新。滚出所有待审块时，右上角操作隐藏

#### Scenario: Decide on the navigation target while a different hunk is visible

- **WHEN** 同一 Run 中有两处已发布的独立待审改动，作者从清单定位第一处，拖动滚动条使第二处成为视口内第一处可见改动，再点击右下角的保留
- **THEN** 只将导航选中的第一处标为已保留。第二处继续待审，作者可用右上角的撤回处理它

#### Scenario: Inspect a deletion or choose an older run

- **WHEN** 作者在当前会话中明确选择较早的待审 Run，再打开一份只有删除改动的文档，而同一作品正在运行的 Run 又发布了一批改动
- **THEN** 编辑区保留作者明确选择的较早 Run，在删除位置显示旧文并可处理该块。同步审阅该 Session 的清单和操作仍作用于该次选择

#### Scenario: Hide review controls after resolving the last pending run

- **WHEN** 作者结清最近一轮的全部待审项，较早一轮仍有一处冲突，之后也处理完较早一轮
- **THEN** 较早一轮的待审项在结清前仍可查看。当前会话的待审项全部结清后，待审清单和编辑区审阅标记及操作一起隐藏，即使已有成功操作结果

#### Scenario: Show a new pending edit after clearing an active run's published changes

- **WHEN** 作者在 Run 仍运行时结清已发布的所有待审项，同一 Run 随后又提交并发布一次正文改动
- **THEN** 暂无待审项时隐藏该轮的待审面板和编辑区审阅控件。下一次发布后，该轮重新显示新的待审项并提供保留和撤回

#### Scenario: Find a document’s own review across concurrent runs

- **WHEN** 同书两个 Session 分别发布章节甲和乙的待审改动，作者在两个章节之间切换，而侧栏保持在其中一个 Session
- **THEN** 未显式选定其他审阅 Run 时，编辑区各自显示当前章的实际待审改动，侧栏仍只显示其所选 Session 的待审记录；一个 Run 结束或审阅完成不误清另一个 Run 的待审项

### Requirement: Omit the generic running hint from pending reviews

Harness 待审栏在有待审文件可显示时，SHALL 让现有标题区直接接文件清单。待审栏 MUST NOT 因审阅 Run 正在运行而显示或播报「写作进行中，可以审阅已发布的改动」或对应英文提示，亦不得为该说明保留空行。消息区原有的 Run 状态与审阅栏的操作结果、冲突和错误反馈 SHALL 保持不变。已发布的待审改动仍 SHALL 可在 Run 运行时查看、定位、保留或撤回。

#### Scenario: Show pending files without a second running notice

- **WHEN** 所查看的会话 Run 仍在运行，且已发布待审文件，作者在简体中文或英文界面打开该会话
- **THEN** 消息区仍显示该 Run 正在运行，待审标题下直接显示待审文件清单，不显示或播报额外的运行说明；作者仍可定位及处理已发布的改动

### Requirement: Keep or undo only the selected pending AI changes

保留和撤回 SHALL 绑定作者操作时所见的已发布审阅版本，以及其中选中的单处审阅单元或该版本的全部待审单元。关联成员 SHALL 与所见版本一并核对。若目标或成员已经变化，系统 SHALL 提示改动已更新或显示冲突，并刷新审阅详情。后台 SHALL 持久化受理决定对应的提交边界、目标和处理结果。未包含在所见版本中的后续提交 SHALL 留在该决定范围外，继续作为待审改动处理。

保留 SHALL 把所选改动标为已审阅，MUST NOT 重写稿件文件或保存作者草稿。撤回 SHALL 通过 Writer 受管提交路径对当前稿件提交所选 AI 改动的反向修改。系统 SHALL 核对目标身份、当前修订及实际受影响的范围，并保留能够无歧义定位的后续非重叠修改。遇到范围重叠、定位歧义、目标缺失或提交前修订变化时，系统 SHALL 报告对应冲突并保留待处理状态，MUST NOT 以旧快照覆盖当前文件或经撤回复活已删文件。

该 Run 后续对已处理位置进行的实际改动 SHALL 作为新的待审项，使用后续写入所依据的版本作为该项的基线。作者保留一处改动后，同一 Run 再次调整该处时，安全撤回后一次改动 SHALL 恢复这次调整前已保留的正文。

撤回新建主体或伏笔的首次说明 SHALL 仅移除可安全定位的 AI 说明内容，并保留已创建的卡片、属性、关联引用和作者的后续非重叠改动。

对有未保存草稿的文档，系统 SHALL 保留原草稿和显式保存语义。确认草稿中的作者修改与待撤回范围无重叠时，SHALL 允许在已保存正文撤回，保留原草稿并沿用已有修订冲突处理。草稿与撤回位置重叠或无法安全判断是否重叠时，SHALL 保留草稿并报告冲突。

已知必须共同保留或撤回的改动 SHALL 作为一个审阅单元，包括同一搬移的删除和新增，以及同一次受支持正文改动引发的关联引用变化。对这类审阅单元，SHALL 一并核对和处理，核对受阻时不得只撤回其中一侧。若撤回会触发未归入该审阅单元的引用或正文变化，SHALL 报告冲突并保留当前稿件。批量撤回 SHALL 处理这次受理范围内其余能够安全撤回的待处理项，分别报告实际提交、冲突和其他失败。跨文件写入发生部分失败时，SHALL 保留实际结果和未完成项，MUST NOT 把部分结果标为整组已撤回。已保留或已撤回的项 MUST NOT 再次受本轮批量操作影响。

#### Scenario: Keep a published edit and undo a later replacement in the same active run

- **WHEN** AI 保存一处正文改动，作者在 Run 仍运行时点击保留，随后同一 Run 再次调整并提交该处正文
- **THEN** 后一次调整显示为新的待审项。撤回它恢复作者先前保留的正文，本轮工具仍可继续依据当前已保存的稿件和实际回执工作

#### Scenario: Limit a bulk decision to the published version selected by the author

- **WHEN** 作者对所见版本选择全部撤回并获受理，之后同一 Run 又发布了独立的正文提交
- **THEN** 批量操作仅处理已受理版本的待审单位，新提交保持待审。随后发起的新决定可以处理新提交

#### Scenario: Reject a stale target whose position or linked edits have changed

- **WHEN** 作者从旧清单决定保留或撤回某块，而新发布内容已改变该块指向的正文或已知关联成员
- **THEN** 系统刷新详情并显示目标已更新或冲突。旧操作没有作用到变化后的目标或因排序变化占用旧位置的其他改动

#### Scenario: Respect a concurrent undo during a later tool write

- **WHEN** 作者撤回已发布的正文改动，而同一 Run 的后续工具先前已读到这次撤回所改动的稿件修订
- **THEN** 撤回提交后，工具沿用现有修订和引用核对。依赖旧修订的写入得到已有的冲突结果，合法独立写入可继续提交，审阅过程无需阻塞 Run 等待决定

#### Scenario: Keep a hunk and undo the remainder without erasing a later edit

- **WHEN** 作者保留一处 AI 改动，随后保存了与另一处 AI 改动无重叠的文字，再对本轮选择全部撤回
- **THEN** 已保留的改动和作者后来保存的文字仍在，安全定位的其余待处理 AI 改动被撤回，清单按实际结果更新

#### Scenario: Undo the first description of a newly created card

- **WHEN** AI 创建主体和伏笔时分别提交首次说明，作者保留主体的说明并撤回伏笔的说明
- **THEN** 主体说明保持已保存内容，伏笔说明撤回对应的 AI 正文。两份卡片、属性及关联引用均保留

#### Scenario: Preserve an unsaved overlapping draft during bulk undo

- **WHEN** 待撤回的一个 AI 改动与未保存草稿重叠，另一个独立改动保持可安全撤回
- **THEN** 草稿仍可编辑且未自动保存，重叠改动保持待处理并显示冲突，独立改动实际撤回

#### Scenario: Review a coupled edit as a unit

- **WHEN** 同一审阅单元包含搬移的旧位置和新位置，或正文改动及其已知的关联引用变化，且其中一处发生冲突
- **THEN** 选择任一位置均指向整个审阅单元，撤回因冲突受阻，不会只撤回其中一侧

#### Scenario: Preserve a reference added after the AI edit

- **WHEN** AI 增加了大纲情节点，且作者在本轮之后保存了一处关联该情节点的引用
- **THEN** 撤回情节点时报告该引用冲突，保留情节点及后来增加的引用

#### Scenario: Report a partial bulk write

- **WHEN** 批量撤回已成功写入第一份文档，随后另一份文档写入失败
- **THEN** 系统显示已完成和失败的文档及对应改动，失败部分仍待处理，已完成的撤回不会因重试再次执行

### Requirement: Distinguish pending additions and deletions in both themes

Harness 待审清单的「全部保留」SHALL 使用与编辑区「保留」相同的主题主操作按钮样式，夜间主题使用填充的金色强调样式。「全部撤回」SHALL 使用次要操作样式。两者均作用于选定 Run 已发布版本中的待处理范围。主按钮强调 SHALL 保持现有焦点和激活行为。

编辑区 SHALL 在日间和夜间主题用清晰可辨的 `+` 和 `−` 标记区分新增行与删除行，替换涉及的新增行和删除旧文均可识别。两套主题的增删底色及符号 SHALL 与普通正文清晰可辨，当前视口内选中的改动块 SHALL 具有独立的可见强调。审阅装饰 SHALL 保持正文、复制及保存语义。

Session 待审文件清单 SHALL 按文件显示当前 Run 仍待审的 Markdown 源码增删行数 `+N −M`。行级替换按变更前后的行分别计入删除和新增。计数 SHALL 基于精确编辑片段裁剪前的原始变更行范围，排除相邻未改行、独立属性和已处理的改动。可靠行范围不可用时 SHALL 省略相应计数。每次发布或处理改动后 SHALL 更新行数。编辑区右下角的跳转位置和计数 SHALL 继续使用可定位的待审改动块。

#### Scenario: Count a word replacement as a line addition and deletion

- **WHEN** 一份文档的一个已发布待审块只替换一行中的一个词，作者在日间与夜间主题分别打开该文档
- **THEN** 清单为该文档显示 `+1` 和 `−1`，编辑区可区分新增行和删除旧文，右下角将它计为一个可定位的待审块。夜间主题的「全部保留」是金色填充的主操作

#### Scenario: Calculate counts from remaining pending changes

- **WHEN** 一份文档有两个独立待审块，作者保留第一个块，随后该 Run 又发布一次正文改动
- **THEN** 清单先移除已保留块的行数，再按新发布的待审差异更新。右下角按当前可定位的待审块更新跳转计数

### Requirement: Recover pending reviews without replaying manuscript writes

后台 SHALL 持有并在本地持久化待审阅改动和处理结果，使作者可在关闭侧栏、切换页面、重载界面或重启后恢复。恢复 SHALL 按实际提交和当前修订核对状态。若提交状态缺乏可靠记录，SHALL 报告审阅信息不完整，保留实际稿件。恢复审阅记录 MUST NOT 自动重放 AI 写入或撤回。正文摘录及反向改动内容 MUST NOT 写入诊断日志。

作品或其 Session 的硬删除 SHALL 清理对应审阅状态。删除处理中 SHALL 防止该作用域的审阅写入与删除交错造成内容复活。重启恢复或迟到的审阅更新 MUST NOT 重建已删除的审阅、会话或作品，且不影响其他作品的状态。

#### Scenario: Resume reviewing after restarting the app

- **WHEN** 作者保留一块、撤回另一块，关闭侧栏或退出并重新打开作品和会话
- **THEN** 其余待处理块仍可定位，处理结果与磁盘一致，重新发起全部撤回只作用于尚未处理的项

#### Scenario: Delete a session or book with an unresolved review

- **WHEN** 作者硬删除带有未处理审阅的 Session 或作品，并在后台仍有审阅更新时重启
- **THEN** 已删除作用域的审阅不会重新出现，审阅恢复不会重建会话或作品，其他作品的审阅仍可打开
