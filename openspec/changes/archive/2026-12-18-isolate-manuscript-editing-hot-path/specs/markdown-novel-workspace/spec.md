## ADDED Requirements

### Requirement: Apply author edits independently of derived workspace views

五类 Markdown 正文的已确认作者输入 SHALL 在编辑事务中更新所属作品与文档的最新草稿和对应待审范围，无需等待 React 提交、预览或布局测量。提交、复制草稿及审阅决定 SHALL 各按既有规则取得对应草稿版本。提交所依据的文本、基线、草稿代次和适用的审阅映射 SHALL 来自同一快照。

可确认来自同一编辑器实例、同一文档及当前本地编辑代次的文本回传 MUST NOT 再次提取或比较全文，也不得作为外部正文替换。修订就绪、审阅范围绑定和只读状态 SHALL 独立应用。相同文本本身不足以判断来源相同。

#### Scenario: Keep the last input when leaving during a delayed preview and save

- **WHEN** 保存快照 A 尚未核对，作者继续输入 B，分屏预览还停留在 A，随后立即切章或退出
- **THEN** A 的在途快照不变，原文档的 B 及对应审阅位置在离开前已更新；A 的核对不能清除 B，后续写入和退出沿用现有保存规则
- **AND** 关闭自动保存且没有显式保存请求时，切章或退出不提交这些输入

#### Scenario: Apply a revision or review binding even when text is unchanged

- **WHEN** 同文档的本地编辑回传后又收到正文相同的已确认修订或新的审阅绑定
- **THEN** 本地回传无需重新提取全文或替换 CodeMirror 文档；后到的有效修订仍报告就绪，审阅范围按有效绑定更新，光标、选区和普通撤销保持

#### Scenario: Keep only confirmed composition text

- **WHEN** 作者组词期间触发保存或离开，候选最终确认或取消
- **THEN** 候选中间文字不被写入磁盘，最终确认的事务按现有保存规则处理；取消或未确认即离开时仍保留组合前已确认的输入

### Requirement: Count manuscript characters in Unicode code points

五类正文的状态栏 SHALL 按当前稿件文本的 Unicode 码点计数，包含空白和换行。作者事务后 SHALL 与最新正文相符，即使分屏渲染尚在追赶。无草稿时使用当前文档，适用只读生成预览时使用其正文，未接受的行内建议及审阅装饰不进入计数。已保存正文的删除确认计数仍使用磁盘版本。

#### Scenario: Count exact characters through mixed edits

- **WHEN** 作者在含中文、英文、emoji 和 CRLF 的长章中多选替换、在 Unicode 边界粘贴，再撤销和重做
- **THEN** 每次事务后的计数均等于对应正文按码点逐个统计的结果，行尾转换和代理对边界不会累积误差

#### Scenario: Display the count for the relevant text source

- **WHEN** 作者在分屏中编辑正文、撤销一条已接受的续写建议，再打开该章的删除确认
- **THEN** 状态栏跟随每次实际正文编辑；删除确认始终显示已保存正文的字符数
- **AND** 无草稿且章节进入或退出适用的只读生成预览时，状态栏改为对应正文的计数，不触发保存

## MODIFIED Requirements

### Requirement: Chapter navigation is independent of body editing

当章节目录数据快照、目录状态、搜索词、选中章和界面语言均保持不变时，正文内容、草稿、生成预览或编辑模式的单独更新 SHALL 不重新从目录筛选章节、不重新执行逐章搜索匹配，也不重新生成章节列表行。同次打开作品期间，连续有效回读的章节身份、顺序和行数据等价，且搜索词、选中章和界面语言未变时，应用 SHALL 复用章节行和筛选结果。目录完整性、不可读条目、诊断和操作可用性 SHALL 独立采用最新有效结果。

章节导航 SHALL 响应搜索、选中项、界面语言及有效目录状态和数据变化。搜索 SHALL 沿用标题回退与全半角、大小写及首尾空白的处理方式，匹配后保留原目录章号与总章数。修改搜索词 SHALL 将列表滚动到顶部；同次打开作品期间切章或切到非章节区块 SHALL 保留搜索词，打开另一本作品 SHALL 不沿用上一作品的搜索词。

工作区 SHALL 在有效目录元数据变化时更新文档的分类与定位结果。正文的单独更新 MUST NOT 重算主体、伏笔分类、文档和章序查找。搜索输入、标题来源和语言不变时，选中章变化 MUST NOT 重新匹配所有标题，也不得重建无关行。

#### Scenario: Edit, undo, or switch modes without recalculating the list

- **WHEN** 大作品的章节导航输入不变，作者编辑正文、撤销或切换 Markdown 模式
- **THEN** 草稿和编辑、预览模式按既有规则更新，不重新筛选目录或重新生成章节列表行；即使搜索只匹配一章也如此

#### Scenario: Find and select a chapter while preserving the unsaved draft

- **WHEN** 关闭自动保存后，作者更改搜索词，用带首尾空白的全角或不同大小写词语只匹配原第 3 章，再用键盘选中该章、编辑正文并切章返回
- **THEN** 搜索时列表滚回顶部，匹配章仍显示原章号和原总章数；恢复完整列表后章序不变，返回原章时草稿仍在且未被自动保存

#### Scenario: Refresh the chapter list when the navigation changes

- **WHEN** 有效目录结果反映章节新建、改名、换序或删除，或目录读取状态发生变化
- **THEN** 列表按最新有效目录更新，搜索词继续生效，并保留加载、局部错误、读取失败和已确认无章节的区分；切换界面语言时章节区文案也随之更新

#### Scenario: Reuse equivalent chapter rows while updating file status

- **WHEN** 作者在千章目录中搜索，回读后可读章节的身份、顺序和行数据未变，但多了一份不可读文件
- **THEN** 不重复逐章匹配标题或生成列表行，搜索结果及原章号保留，局部错误和可执行的目录操作按最新结果更新
- **AND** 随后该文件修复并成为可读章节时，列表、计数、搜索结果和错误提示随之更新

#### Scenario: Change the selected chapter without repeating search matching

- **WHEN** 作者在千章作品的搜索结果中切换选中章，目录、搜索词和语言均未变化
- **THEN** 搜索结果、原章序、总数和列表滚动保持，选中状态仅在相应行更新
- **AND** 编辑当前章不会重算其他文档分类或重复扫描目录以定位正文

### Requirement: Three Markdown workspace modes

作品简介、章节正文、全书大纲、主体说明和伏笔说明 SHALL 在文档区域右上角提供「源码」「分屏」「预览」三个可用键盘操作的切换控件，并明确显示当前模式。源码模式 SHALL 允许编辑 Markdown。分屏模式 SHALL 将源码编辑器与实时渲染并排显示。预览模式 SHALL 只显示渲染内容，正文不可编辑，界面保存操作和 `Ctrl+S` 均不可在此模式提交正文。基本信息、主体和伏笔的属性编辑入口 SHALL 在三种模式中可用。

上述五类文档 SHALL 共用一项本机显示模式偏好，首次默认分屏，跨文档及应用重启恢复用户选择。可用宽度不足以并排显示两个面板时，分屏偏好 SHALL 暂以源码显示，提示用户临时布局，并保持三个模式控件可用。空间恢复时 SHALL 恢复分屏。用户明确选择源码或预览时 SHALL 更新偏好，后续空间变化沿用该选择。

从纯预览主动定位待审改动 SHALL 等同于用户选择正常源码模式，更新当前模式、工具栏和本机偏好。不存在单独的只读源码审阅模式。已有源码或分屏选择 SHALL 保持不变。文档恢复、后台发布、审阅刷新和已被后续模式选择取消的定位 MUST NOT 代替用户切换模式。未提交的章节流式预览仍保持只读。

同一文档的模式切换 SHALL 保留未保存正文、源码光标和撤销历史，并恢复相应的阅读位置。分屏和预览 SHALL 渲染当前未保存草稿，没有草稿时显示当前文档内容，章节生成预览遵循 Harness 的适用条件。开启自动保存时，从源码或分屏显式进入纯预览前 SHALL 安排保存已有的合格输入，不等待完成；该请求可以在预览期间完成。除此以外，切换模式、调整侧栏宽度、开关 AI 面板或改变窗口大小本身 MUST NOT 改变草稿、磁盘正文或保存状态。

稿件渲染 SHALL 支持标题、段落、强调、列表、引用、行内代码、围栏代码块和 GFM 表格。原始 HTML SHALL 保持惰性，大纲情节点注释 SHALL 保留在 Markdown 源码中并在渲染中隐藏。

全书大纲的分屏预览和纯预览 SHALL 兼容以单行章节标记 `<!-- chapter:章节ID -->` 开头、且同一源码行随后有概要正文的无序列表项。预览 SHALL 隐藏该标记并把章号和概要渲染在原列表项内，不改写源码，不改变原始 HTML 的处理，也不丢失分屏所用的源行位置。代码中的字面标记不适用此兼容行为。

实际显示源码模式时 SHALL 跳过隐藏 Markdown 预览的派生、解析和锚点测量。分屏可合并尚未渲染的中间版本，SHALL 在持续输入期间继续更新并在停止输入后渲染最新正文。预览 MUST NOT 倒退到已经取代的渲染版本，也不得在切换文档、模式或取消生成预览后采用已失效的结果。显式进入纯预览时 SHALL 优先渲染当前正文。

分屏的预览锚点和行号 SHALL 对应实际显示的 Markdown 版本。两侧文档版本不匹配时 MUST NOT 用旧版锚点定位新版正文。跟进当前版本后 SHALL 恢复按逻辑源码位置双向滚动，保留主动滚动的方向、快速跳转校准和底部对齐。

#### Scenario: Render the same unsaved draft across modes

- **WHEN** 关闭自动保存后，作者首次在有足够空间的窗口打开其中一类文档，在分屏中输入包含 Markdown 结构的文本，再切换到预览及源码
- **THEN** 分屏默认并排显示两栏，预览实时更新。纯预览显示同一份草稿，不能编辑或保存正文。返回源码时恢复草稿、光标和撤销历史，磁盘保持上一次保存的正文

#### Scenario: Keep the chosen mode across documents and restarts

- **WHEN** 关闭自动保存后，作者留下未保存草稿并选择预览，未发起待审定位即切换到另一类文档，再回到原文档，随后关闭并重启应用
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

#### Scenario: Enter preview with autosave enabled

- **WHEN** 作者修改正文后在 2 秒内进入纯预览，并在预览按 `Ctrl+S`
- **THEN** 离开编辑模式时只安排一次保存，预览立即显示当前文字，快捷键不发出新写入；回执不切回源码，返回编辑时保留光标和撤销历史

#### Scenario: Keep the split preview moving during sustained editing

- **WHEN** 作者在长章连续输入多批文字，产生比渲染更快的正文更新
- **THEN** 编辑和保存可读取最新作者正文；预览在停笔前仍更新，已渲染版本不倒退，停笔后最终显示完整的最新正文
- **AND** 预览仍在追赶时的滚动不使用旧版行号联动新版源码，就绪后恢复双向联动

#### Scenario: Drop preview work when the document or mode changes

- **WHEN** 分屏有待处理的旧章正文，作者切到新章、切为源码或取消生成预览
- **THEN** 旧任务的结果不能闪现或用于滚动，实际显示源码时没有隐藏预览工作
- **AND** 进入纯预览时显示当前符合条件的正文，按原有规则保持只读并处理已有的保存请求
