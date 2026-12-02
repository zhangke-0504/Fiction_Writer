## MODIFIED Requirements

### Requirement: Three Markdown workspace modes

作品简介、章节正文、全书大纲、主体说明和伏笔说明 SHALL 在文档区域右上角提供「源码」「分屏」「预览」三个可用键盘操作的切换控件，并明确显示当前模式。源码模式 SHALL 允许编辑 Markdown。分屏模式 SHALL 将源码编辑器与实时渲染并排显示。预览模式 SHALL 只显示渲染内容，正文不可编辑，界面保存操作和 `Ctrl+S` 均不可在此模式提交正文。基本信息、主体和伏笔的属性编辑入口 SHALL 在三种模式中可用。

上述五类文档 SHALL 共用一项本机显示模式偏好，首次默认分屏，跨文档及应用重启恢复用户选择。可用宽度不足以并排显示两个面板时，分屏偏好 SHALL 暂以源码显示，提示用户临时布局，并保持三个模式控件可用。空间恢复时 SHALL 恢复分屏。用户明确选择源码或预览时 SHALL 更新偏好，后续空间变化沿用该选择。

同一文档的模式切换 SHALL 保留未保存正文、源码光标和撤销历史，并恢复相应的阅读位置。分屏和预览 SHALL 渲染当前未保存草稿，没有草稿时显示当前文档内容，章节生成预览遵循 Harness 的适用条件。切换模式、调整侧栏宽度、开关 AI 面板或改变窗口大小时，应用 SHALL 保持未保存草稿、磁盘正文和保存状态。

稿件渲染 SHALL 支持标题、段落、强调、列表、引用、行内代码、围栏代码块和 GFM 表格。原始 HTML SHALL 保持惰性，大纲情节点注释 SHALL 保留在 Markdown 源码中并在渲染中隐藏。

全书大纲的分屏预览和纯预览 SHALL 兼容以单行章节标记 `<!-- chapter:章节ID -->` 开头、且同一源码行随后有概要正文的无序列表项。预览 SHALL 隐藏该标记并把章号和概要渲染在原列表项内，不改写源码，不改变原始 HTML 的处理，也不丢失分屏所用的源行位置。代码中的字面标记不适用此兼容行为。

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

#### Scenario: Render an existing outline with chapter markers at the start of list items

- **WHEN** 作者打开含有连续 `- <!-- chapter:ch-221 --> 221 概要正文` 样式列表项的大纲，并在分屏与纯预览之间切换
- **THEN** 两种模式都把各章的章号和概要作为列表项显示，而不是只显示圆点；章节标记不出现在渲染正文中
- **AND** 分屏滚动仍对应原源码列表项，切换模式后标记和概要仍原样保留在源码中，磁盘正文和保存状态不变

#### Scenario: Preserve literal examples and filtering of raw HTML

- **WHEN** 同一份大纲还含有围栏代码块中的章节标记示例、独立的章节标记和其他原始 HTML
- **THEN** 代码块中的示例按字面显示，独立章节标记仍隐藏，其他原始 HTML 的原有过滤行为不变
