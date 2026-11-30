## MODIFIED Requirements

### Requirement: Library search and editable basic information

书库 SHALL 按小说名和文件中已有的作者元数据做部分匹配，不匹配题材，不为无作者作品捏造作者信息。小说工作区 SHALL 提供「基本信息」详情页，在文档区编辑简介，在「编辑基本信息」弹窗中只编辑小说名、题材和文风。小说名与简介 SHALL 分别在各自的保存操作中校验非空白；题材和文风 SHALL 可留空。

属性保存 SHALL 保留已保存的简介及其他元数据，不提交简介草稿；简介保存 SHALL 保留已保存的属性，并保存 Markdown 原文，不因校验而裁剪正文。弹窗取消或关闭 SHALL 只舍弃未提交的弹窗输入，简介草稿不受影响。弹窗打开时 `Ctrl+S` SHALL 只提交弹窗；弹窗关闭时 `Ctrl+S` SHALL 遵循 Markdown 正文的模式限制。

两条保存路径 SHALL 使用同一个 `book.md` 的预期修订防止覆盖。应用 SHALL 仅在确认属性提交的预期修订与简介草稿基线一致、读回的是本次提交的修订、已保存的简介与草稿基线一致时，更新简介草稿的修订基线，且继续显示未保存状态。当检测到外部更新或无法证明读回的是本次提交时，应用 SHALL 保留草稿及原基线，不将它视为已保存或自动移到外部修订。弹窗提交发生冲突时 SHALL 保持打开、保留输入并显示冲突，不得自动按新修订重试旧输入。

#### Scenario: Search title or existing author but not genre

- **WHEN** 用户用一个词的片段查询，且该词分别出现在三个作品的书名、已有作者和题材中
- **THEN** 对应词片段可以匹配书名或已有作者，仅在题材中出现的匹配词不使作品命中

#### Scenario: Save and reopen basic information without a model

- **WHEN** 未配置模型的作者修改小说名、题材和文风并保存，再修改并保存简介，然后关闭并重新打开应用和作品
- **THEN** 导航和书库使用新书名，详情展示已保存的简介，弹窗显示已保存的属性，作品身份和引用未改变

#### Scenario: Rename a novel while its synopsis has unsaved changes

- **WHEN** 作者编辑简介但未保存，切到预览，用「编辑基本信息」弹窗和 `Ctrl+S` 保存新书名
- **THEN** 新书名生效，磁盘上的简介不变，预览仍显示未保存的简介草稿
- **AND** 作者切回源码或分屏后可以保存该草稿，且新书名及其他属性不变

#### Scenario: Cancel or submit invalid basic information independently

- **WHEN** 作者取消修改过属性的弹窗，或尝试保存空白小说名、空白简介
- **THEN** 取消不改写磁盘也不改动简介草稿；空白小说名或空白简介只在各自的保存入口报错，不提交不合格内容，也不丢弃输入

#### Scenario: Preserve both unsaved inputs on a background update

- **WHEN** 作者有未保存的简介草稿和属性弹窗输入，后台或外部编辑器更新 `book.md` 后，作者尝试保存旧弹窗
- **THEN** 应用报告冲突并保留弹窗输入和简介草稿，磁盘保留外部版本；关闭弹窗后，作者仍可复制简介草稿或选择重载磁盘版本

#### Scenario: Do not mistake a later metadata write for the local commit

- **WHEN** 作者在有简介草稿时保存属性，随后外部只修改 `book.md` 的属性，并且该修改先于应用读回本次保存结果
- **THEN** 应用不把简介草稿移到外部更新的修订，继续保留草稿并提示冲突，不能用旧简介草稿覆盖外部版本

### Requirement: Three Markdown workspace modes

作品简介、章节正文、全书大纲、主体说明和伏笔说明 SHALL 在文档区域右上角提供「源码」「分屏」「预览」三个可用键盘操作的切换控件，并明确显示当前模式。源码模式 SHALL 允许编辑 Markdown。分屏模式 SHALL 将源码编辑器与实时渲染并排显示。预览模式 SHALL 只显示渲染内容，正文不可编辑，界面保存操作和 `Ctrl+S` 均不可在此模式提交正文。基本信息、主体和伏笔的属性编辑入口 SHALL 在三种模式中可用。

上述五类文档 SHALL 共用一项本机显示模式偏好，首次默认分屏，跨文档及应用重启恢复用户选择。可用宽度不足以并排显示两个面板时，分屏偏好 SHALL 暂以源码显示，提示用户临时布局，并保持三个模式控件可用。空间恢复时 SHALL 恢复分屏。用户明确选择源码或预览时 SHALL 更新偏好，后续空间变化沿用该选择。

同一文档的模式切换 SHALL 保留未保存正文、源码光标和撤销历史，并恢复相应的阅读位置。分屏和预览 SHALL 渲染当前未保存草稿，没有草稿时显示当前文档内容，章节生成预览遵循 Harness 的适用条件。切换模式、调整侧栏宽度、开关 AI 面板或改变窗口大小时，应用 SHALL 保持未保存草稿、磁盘正文和保存状态。

稿件渲染 SHALL 支持标题、段落、强调、列表、引用、行内代码、围栏代码块和 GFM 表格。原始 HTML SHALL 保持惰性，大纲情节点注释 SHALL 保留在 Markdown 源码中并在渲染中隐藏。

#### Scenario: Render the same unsaved draft across modes

- **WHEN** 作者首次在有足够空间的窗口打开其中一类文档，在分屏中输入包含 Markdown 结构的文本，再切换到预览及源码
- **THEN** 分屏默认并排显示两栏，预览实时更新。纯预览显示同一份草稿，不能编辑或保存正文。返回源码时恢复草稿、光标和撤销历史，磁盘保持上一次保存的正文

#### Scenario: Keep the chosen mode across documents and restarts

- **WHEN** 作者留下未保存草稿并选择预览，切换到另一类文档，再回到原文档，随后关闭并重启应用
- **THEN** 本次应用生命周期内，各文档按同一偏好进入预览，回到原文档时仍显示它的未保存草稿
- **AND** 重启后应用恢复本机预览偏好，文档从磁盘读取

#### Scenario: Adapt split mode to available space

- **WHEN** 作者将侧栏拖宽或缩小窗口，以致分屏无法正常显示，然后重新释放足够的空间
- **THEN** 暂时显示源码及窄窗口提示，三种切换控件仍可操作，恢复足够空间后重新并排显示源码和预览
- **AND** 如果作者在空间不足时明确切换为源码或预览，界面在空间恢复后保持该选择

#### Scenario: Render a manuscript with hidden outline markers

- **WHEN** 作者打开包含标题、列表、引用、代码、表格、情节点注释和原始 HTML 的大纲
- **THEN** 预览按 Markdown 语义显示正文，原始 HTML 无可执行效果，情节点注释可在源码查看并随原文保存

### Requirement: Revision-aware Markdown body drafts

作品简介、章节正文、全书大纲、主体说明和伏笔说明 SHALL 支持在源码及分屏模式显式保存，并通过当前文档的修订检查提交。应用生命周期内切换文档或页面 SHALL 保留每份未保存草稿。收到后台或外部修改后的同一文档时，干净视图 SHALL 刷新。已有草稿时 SHALL 保留草稿并提示冲突，提供复制草稿和重载磁盘版本的操作，阻止以旧修订覆盖文件。打开的文档被删除时，应用 SHALL 保留可复制的草稿，且不得通过正文保存重建已删除文件。

#### Scenario: Switch documents without committing a synopsis, outline, or description

- **WHEN** 作者修改简介、大纲、主体说明或伏笔说明，在显式保存前切到其他文档或返回书库，再重新打开原信息
- **THEN** 该文档仍显示自己的未保存草稿，磁盘保持上一次保存的正文

#### Scenario: Preserve a draft when a document changes or is deleted

- **WHEN** 作者已有任一类 Markdown 正文草稿，后台或外部编辑器更新该文档，或应用收到该文档的删除通知
- **THEN** 更新时保留草稿并提示冲突，作者可复制或重载。删除时提供复制草稿的操作，文件保持删除状态

### Requirement: Fixed application viewport and independent workspace scrolling

Writer SHALL fit within the available window without a root document scrollbar. The book synopsis, chapter list, subject list, subject details, clue list, clue details, whole-book outline, and chapter body SHALL each offer native vertical scrolling when their visible content overflows. In split mode both Markdown panes SHALL offer native scrolling. Wheel input over a region, including continued input at either boundary, SHALL leave the root document and neighboring regions at their current positions, with synchronized scrolling scoped to the two panes of the same split Markdown document. Users SHALL be able to drag the overflowing region's scrollbar thumb. Read-only scroll regions SHALL also be reachable and scrollable by keyboard.

#### Scenario: Scroll chapter rows alongside a long asset list

- **WHEN** the chapter list and either asset list both exceed their available height
- **THEN** users can independently reach the last chapter and the last subject or clue, while the chapter count, search, and create action and the central title and create action remain visible

#### Scenario: Open and return from a long subject or clue

- **WHEN** a user scrolls an asset list and opens a subject or clue with a long body
- **THEN** its details open at the top, its title and return action remain accessible while scrolling, and the final content including clue relationships can be reached
- **AND** returning from details restores the corresponding list's prior scroll position within its current bounds

#### Scenario: Read and save a long synopsis, outline, or chapter in a short window

- **WHEN** a user opens a long synopsis, outline, or chapter, including at the minimum supported window size with Harness open
- **THEN** the Markdown panes scroll within their visible areas and the mode controls stay visible. In source or split mode the save control stays visible

#### Scenario: Reach long forms without root scrolling

- **WHEN** a settings form or modal, including the Edit Basic Information modal, extends beyond its available space
- **THEN** the user can reach its final fields and actions via scrolling within that page section or modal

#### Scenario: Align split panes while keeping other panels fixed

- **WHEN** the author scrolls either pane in a split Markdown document with long wrapped paragraphs and rendered blocks of different heights
- **THEN** the other pane follows the corresponding content by source position, and the chapter list, AI sidebar, and root document keep their positions even at scroll boundaries

### Requirement: Workspace content grid

小说工作区 SHALL 占满主栏，由顶栏、小说导航、文档区域和按需打开的 AI 侧栏组成，各栏以分隔线相隔，不使用外层画框和独立的书库返回行。返回书库的入口 SHALL 位于小说导航顶部并保留「返回书库」名称，导航头部 SHALL 显示当前作品名。

文档区域 SHALL 按可用宽度铺排内容，不以固定宽度上限把简介编辑区或资产列表限制在左侧：

- 「基本信息」详情 SHALL 沿用文档详情布局：页标题仍为「基本信息」，右上角提供可用键盘操作的「编辑基本信息」铅笔按钮和 Markdown 模式控件。主区 SHALL 显示简介标签、保存状态、字符数和通栏 Markdown 工作区；不显示主体或伏笔详情才使用的返回列表和删除操作。属性弹窗关闭后，键盘焦点 SHALL 回到编辑入口。
- 主体和伏笔列表 SHALL 按原有分组通栏排布并保留分组标题和空分组提示，组内条目按最小栏宽自动分栏，栏数随文档区域宽度变化，条目顺序与键盘操作顺序一致。
- 伏笔行的回收状态 SHALL 占据固定宽度的列，同一列表中各行的状态文字左缘对齐，不随伏笔标题的长度移动。

文档区域标题 SHALL 与内容共用左缘，不显示与所选分类重复的图标和固定小字；章节标题上方的章节序号 SHALL 保留。

#### Scenario: Fill the document area with the AI sidebar closed

- **WHEN** 作者在 1320 × 900 的窗口中关闭 AI 侧栏，依次打开基本信息、主体和伏笔
- **THEN** 基本信息的简介编辑区和主体、伏笔列表均铺到文档区域的内容右缘，不因固定宽度上限留下整块空白

#### Scenario: Reflow asset rows when the document area narrows

- **WHEN** 作者在主体列表中打开 AI 侧栏，再把窗口缩到 760 × 540
- **THEN** 主体条目改为单栏排列，分组标题和空分组提示仍然可见，章节列表可独立滚动，窗口根文档保持固定

#### Scenario: Keep the synopsis and properties usable in a narrow window

- **WHEN** 作者在宽窗口中以分屏打开基本信息，再打开 AI 侧栏并缩至 760 × 540
- **THEN** 简介编辑区随文档区域收窄，空间不足时暂用源码而不改变分屏偏好，标题、模式按钮、属性入口和简介保存仍可用，窗口根文档不出现横向滚动
- **AND** 作者可在属性弹窗中到达全部字段和操作，关闭后回到编辑入口；恢复足够空间时，若未主动改变模式，简介恢复分屏

#### Scenario: Align payoff status across clue rows

- **WHEN** 伏笔列表中同时存在长短不同的标题，以及已设和未设回收点的伏笔
- **THEN** 各行回收状态的文字左缘对齐，状态和箭头位于行内右侧，读屏仍把每一行朗读为「标题 + 回收状态」的一条目

#### Scenario: Return to the library from the navigation header

- **WHEN** 作者选择小说导航顶部的「返回书库」
- **THEN** 应用回到书库，并按原有规则恢复此前的搜索词和页码
