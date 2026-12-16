## MODIFIED Requirements

### Requirement: Three Markdown workspace modes

作品简介、章节正文、全书大纲、主体说明和伏笔说明 SHALL 在文档区域右上角提供「源码」「分屏」「预览」三个可用键盘操作的切换控件，并明确显示当前模式。源码模式 SHALL 允许编辑 Markdown。分屏模式 SHALL 将源码编辑器与实时渲染并排显示。预览模式 SHALL 只显示渲染内容，正文不可编辑，界面保存操作和 `Ctrl+S` 均不可在此模式提交正文。基本信息、主体和伏笔的属性编辑入口 SHALL 在三种模式中可用。

上述五类文档 SHALL 共用一项本机显示模式偏好，首次默认分屏，跨文档及应用重启恢复用户选择。可用宽度不足以并排显示两个面板时，分屏偏好 SHALL 暂以源码显示，提示用户临时布局，并保持三个模式控件可用。空间恢复时 SHALL 恢复分屏。用户明确选择源码或预览时 SHALL 更新偏好，后续空间变化沿用该选择。

从纯预览主动定位待审改动 SHALL 等同于用户选择正常源码模式，更新当前模式、工具栏和本机偏好。不存在单独的只读源码审阅模式。已有源码或分屏选择 SHALL 保持不变。文档恢复、后台发布、审阅刷新和已被后续模式选择取消的定位 MUST NOT 代替用户切换模式。未提交的章节流式预览仍保持只读。

同一文档的模式切换 SHALL 保留未保存正文、源码光标和撤销历史，并恢复相应的阅读位置。分屏和预览 SHALL 渲染当前未保存草稿，没有草稿时显示当前文档内容，章节生成预览遵循 Harness 的适用条件。切换模式、调整侧栏宽度、开关 AI 面板或改变窗口大小时，应用 SHALL 保持未保存草稿、磁盘正文和保存状态。

稿件渲染 SHALL 支持标题、段落、强调、列表、引用、行内代码、围栏代码块和 GFM 表格。原始 HTML SHALL 保持惰性，大纲情节点注释 SHALL 保留在 Markdown 源码中并在渲染中隐藏。

全书大纲的分屏预览和纯预览 SHALL 兼容以单行章节标记 `<!-- chapter:章节ID -->` 开头、且同一源码行随后有概要正文的无序列表项。预览 SHALL 隐藏该标记并把章号和概要渲染在原列表项内，不改写源码，不改变原始 HTML 的处理，也不丢失分屏所用的源行位置。代码中的字面标记不适用此兼容行为。

#### Scenario: Render the same unsaved draft across modes

- **WHEN** 作者首次在有足够空间的窗口打开其中一类文档，在分屏中输入包含 Markdown 结构的文本，再切换到预览及源码
- **THEN** 分屏默认并排显示两栏，预览实时更新。纯预览显示同一份草稿，不能编辑或保存正文。返回源码时恢复草稿、光标和撤销历史，磁盘保持上一次保存的正文

#### Scenario: Keep the chosen mode across documents and restarts

- **WHEN** 作者留下未保存草稿并选择预览，未发起待审定位即切换到另一类文档，再回到原文档，随后关闭并重启应用
- **THEN** 本次应用生命周期内，各文档按同一偏好进入预览，回到原文档时仍显示它的未保存草稿
- **AND** 重启后应用恢复本机预览偏好，文档从磁盘读取

#### Scenario: Adapt split mode to available space

- **WHEN** 作者将侧栏拖宽或缩小窗口，以致分屏无法正常显示，然后重新释放足够的空间
- **THEN** 暂时显示源码及窄窗口提示，三种切换控件仍可操作，恢复足够空间后重新并排显示源码和预览
- **AND** 如果作者在空间不足时明确切换为源码或预览，界面在空间恢复后保持该选择

#### Scenario: Render a manuscript with hidden outline markers

- **WHEN** 作者打开包含标题、列表、引用、代码、表格、情节点注释和原始 HTML 的大纲
- **THEN** 预览按 Markdown 语义显示正文，原始 HTML 无可执行效果，情节点注释可在源码查看并随原文保存

#### Scenario: Render an existing outline with chapter markers at the start of list items

- **WHEN** 作者打开含有连续 `- <!-- chapter:ch-221 --> 221 概要正文` 样式列表项的大纲，并在分屏与纯预览之间切换
- **THEN** 两种模式都把各章的章号和概要作为列表项显示，而不是只显示圆点；章节标记不出现在渲染正文中
- **AND** 分屏滚动仍对应原源码列表项，切换模式后标记和概要仍原样保留在源码中，磁盘正文和保存状态不变

#### Scenario: Preserve literal examples and filtering of raw HTML

- **WHEN** 同一份大纲还含有围栏代码块中的章节标记示例、独立的章节标记和其他原始 HTML
- **THEN** 代码块中的示例按字面显示，独立章节标记仍隐藏，其他原始 HTML 的原有过滤行为不变

#### Scenario: Remember source mode after a deliberate review jump

- **WHEN** 作者从纯预览点击待审清单中的章节，正常编辑并保存，随后切换到其他文档并重启应用
- **THEN** 点击时直接进入可编辑的源码模式，按钮和 `Ctrl+S` 按正文保存规则生效；之后的文档和重启均沿用源码偏好，除非作者又主动选择其他模式

#### Scenario: Retain split preference during review navigation

- **WHEN** 作者在分屏模式从清单定位另一文档，期间可用宽度一度不足，随后恢复
- **THEN** 分屏源码侧可编辑待审内容，渲染侧只显示 Markdown 正文；窄屏回退不改变偏好，宽度恢复后仍是分屏

### Requirement: Revision-aware Markdown body drafts

作品简介、章节正文、全书大纲、主体说明和伏笔说明 SHALL 支持在源码及分屏模式显式保存，并通过当前文档的修订检查提交。应用生命周期内切换文档或页面 SHALL 保留每份未保存草稿。收到后台或外部修改后的同一文档时，干净视图 SHALL 刷新。除可确认的本次保存或审阅撤回外，已有草稿时 SHALL 保留草稿并提示冲突，提供复制草稿和重载磁盘版本的操作，阻止以旧修订覆盖文件。打开的文档被删除时，应用 SHALL 保留可复制的草稿，且不得通过正文保存重建已删除文件。

正文保存、属性保存或章节排序完成后，应用 SHALL 只在确认同一文档已由本次操作提交、草稿的基线修订和正文与该项提交所依据的版本一致、且有效读回匹配该项提交修订与预期正文时，清除已保存的正文草稿或更新其基线。属性保存和排序 SHALL 保留未提交的正文草稿。正文保存期间产生的后续输入 SHALL 保留为草稿，确认本次提交后 SHALL 以其提交修订和正文作为新草稿基线。条件无法确认时，应用 SHALL 保留草稿和原基线，并按当前磁盘修订显示保存或冲突状态。应用 MUST NOT 用已被较新结果取代的读回改变草稿或当前视图，也不得自动换用外部修订重试旧输入。

有待审改动时，应用 SHALL 随当前草稿保留与其对应的未决范围和边界归属。显式保存只提交发起时的草稿；保存期间继续输入的内容及其位置关系 MUST NOT 被迟到的保存、详情或工作区刷新结果覆盖。丢弃或重载草稿时 SHALL 一并丢弃该草稿专有的范围，以实际读回重新定位。

审阅撤回 SHALL 只提交目标在已保存正文中的反向修改。仅当能核对同一文档的草稿基线、决定时的草稿状态、本次实际提交的修订链与有效读回，并能可靠区分目标和其余输入时，应用 SHALL 同步还原草稿中的目标并将草稿基线更新为确认后的磁盘版本。仍有差异时 SHALL 保持未保存、允许正常显式保存；没有剩余差异时 SHALL 显示已保存。一次决定涉及同一文档的多个块或多个文档时，应用 SHALL 按实际成功的修改更新各自草稿及待审位置，包括未打开的文档，不得将失败或未执行的目标视为已还原。

若草稿在撤回期间已变化，系统 MUST NOT 用决定时的旧草稿覆盖新输入。未经确认的撤回、迟到读回或无法安全合并的修订 SHALL 保留最新草稿及原基线，按实际结果提示未完成或冲突，不自动保存、重试或放弃草稿。

#### Scenario: Switch documents without committing a synopsis, outline, or description

- **WHEN** 作者修改简介、大纲、主体说明或伏笔说明，在显式保存前切到其他文档或返回书库，再重新打开原信息
- **THEN** 该文档仍显示自己的未保存草稿，磁盘保持上一次保存的正文

#### Scenario: Preserve a draft when a document changes or is deleted

- **WHEN** 作者已有任一类 Markdown 正文草稿，发生非本次保存或审阅撤回的后台或外部更新，或应用收到该文档的删除通知
- **THEN** 更新时保留草稿并提示冲突，作者可复制或重载。删除时提供复制草稿的操作，文件保持删除状态

#### Scenario: Preserve an asset description when external metadata changes before readback

- **WHEN** 作者有未保存的主体或伏笔说明，成功保存属性后，外部编辑器在应用读回前只改同一文件的属性
- **THEN** 磁盘保留外部修订，说明草稿和原基线保留，应用提示冲突，可复制草稿且无法用旧基线保存

#### Scenario: Preserve submitted and continued text when a body save reads back an external revision

- **WHEN** 正文保存已经提交，外部编辑器随后写入同一文件，应用读回外部修订，无论作者在保存期间是否继续输入
- **THEN** 应用保留当前草稿文字及原基线，显示冲突，磁盘保留外部修订

#### Scenario: Reconcile body drafts after confirming the saved revision

- **WHEN** 正文保存完成并确认读回匹配本次提交，作者可能已在保存期间继续输入
- **THEN** 应用清除与已提交正文相同的草稿，或保留后续输入并以确认的修订和正文更新草稿基线，作者可以继续保存

#### Scenario: Preserve a chapter draft without a reorder commit based on that draft

- **WHEN** 作者排序时打开的章节有未保存草稿，批次未写入当前章，或排序所依据的该章版本已经包含草稿基线之后的外部更改
- **THEN** 应用保留草稿和原基线，当前磁盘修订与该基线不同时提示冲突

#### Scenario: Reconcile a chapter draft with a confirmed reorder commit

- **WHEN** 作者排序时打开的章节有未保存草稿，排序基于该草稿的原版本提交该章且有效读回匹配提交
- **THEN** 应用更新草稿基线，保留草稿字句，作者可以另行保存正文

#### Scenario: Preserve a newer read result when a save readback arrives late

- **WHEN** 保存后的读回已读取本次提交的文件，但其响应晚于工作区已接受的同一文档较新外部修订
- **THEN** 应用保留较新的文档视图、原草稿基线和冲突提示，晚到的响应无法清除或迁移草稿

#### Scenario: Continue typing while a pending hunk is being saved

- **WHEN** 作者在绿框里润色后保存，在确认读回前又在该块前方插入两行并继续修改框内文字
- **THEN** 磁盘仅包含本次提交的文字，草稿保留后续输入并以已确认的修订为基线；绿框随前方两行平移并包含最新润色，作者可继续保存或撤回该块

#### Scenario: Rebase unsaved changes after a confirmed review undo

- **WHEN** 作者在目标前后分别留下未保存文字，撤回目标后收到本次提交的有效读回和工作区通知，再按 `Ctrl+S`
- **THEN** 撤回本身未把两处草稿写进磁盘，确认后草稿仍标为未保存且不误报修订冲突；再次保存提交两处文字，已还原的目标不会复活

#### Scenario: Finish with a clean draft when all edits were inside the undone unit

- **WHEN** 当前草稿只有一个待审绿框内的润色，作者成功撤回并确认磁盘版本
- **THEN** 正文显示 AI 修改前的原文，没有残留的未保存状态或额外的保存操作

#### Scenario: Reconcile several successful undo targets including an inactive draft

- **WHEN** 作者已在两章留下框外草稿，「全部撤回」在当前章成功撤回两处长度不同的改动，在未打开章撤回一处，另有一处独立改动失败
- **THEN** 两章按实际成功目标更新各自草稿与基线，未成功目标仍待审；重新打开另一章时其框外草稿仍在，两章后续保存均不会写回已撤回的内容

#### Scenario: Protect new input from a late undo response

- **WHEN** 作者点击撤回后继续输入，或回执抵达前已有较新外部修订，无法再核对决定时的草稿与当前文档
- **THEN** 最新输入不会消失，未确认的基线不推进；界面按实际提交或取消结果反馈，存在修订冲突时仍可复制草稿或重载磁盘版本
