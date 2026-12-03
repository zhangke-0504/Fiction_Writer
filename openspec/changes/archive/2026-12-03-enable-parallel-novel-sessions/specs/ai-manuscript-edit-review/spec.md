## ADDED Requirements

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

## MODIFIED Requirements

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
