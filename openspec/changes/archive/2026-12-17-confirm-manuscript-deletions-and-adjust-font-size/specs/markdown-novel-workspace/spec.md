## ADDED Requirements

### Requirement: Confirm manual removal of a manuscript document

作者在工作区手动删除主体、伏笔或章节时，应用 SHALL 先显示确认对话框，指明类型、名称、将永久删除的内容、解除相关引用的影响及操作不可撤销。章节 SHALL 明示目录项和已保存正文会一并移除，显示已保存版本的正文字符数，并在章序已知时显示章序。有未保存修改时 SHALL 单独提示，不能把草稿或生成预览计作已保存正文。确认删除后，现有草稿仍 SHALL 按文档缺失规则可供复制。

删除和清空大纲的确认对话框 SHALL 使用当前界面语言，默认聚焦「取消」，危险操作须明确命名。取消、关闭、按 `Esc` 或点击遮罩 SHALL 退出确认并在入口仍可用时恢复原操作焦点，不提交、不丢弃草稿。确认前 MUST NOT 发出本次写入，弹窗中的保存快捷键不得触发后台保存，重复操作最多提交一次。此确认仅适用于桌面工作区的手动操作，MUST NOT 拦截普通文本编辑、外部变更、Harness 或 Writer MCP 工具操作。

确认 SHALL 绑定发起操作时的作品、文档身份及所示修订。若目标、修订或相关草稿已变化，旧确认 MUST NOT 用于新的目标或版本。冲突、失败或部分提交时 SHALL 提示并按实际结果刷新，不能静默重试或宣称全部成功。

#### Scenario: Cancel removing a subject or clue with edits

- **WHEN** 作者在有未保存说明的主体或伏笔详情点击删除
- **THEN** 弹窗显示该条目的名称、删除后果和未保存提示，初始焦点为取消；此时按 `Ctrl+S` 不保存说明，直接按回车只取消
- **AND** 分别通过关闭、`Esc` 或点击遮罩退出时，文件、关联、选中条目及草稿均保持原状

#### Scenario: Remove only the named item once

- **WHEN** 作者明确确认删除某主体或伏笔，并在提交返回前重复激活确认
- **THEN** 只提交一次；成功后移除目标并解除对它的明确引用，保留其他条目和无关正文

#### Scenario: Confirm a chapter deletion without losing the unsaved draft

- **WHEN** 作者选中第 12 章，修改正文但未保存，点击删除章节
- **THEN** 弹窗显示章序、标题、已保存正文字符数、未保存提示及目录和正文将同时移除的后果，确认前章节和关联仍存在
- **AND** 确认成功后，章节不再出现在目录，关联的伏笔保留且不再指向该章，作者仍能复制未保存草稿但不能用保存操作重建该章

#### Scenario: Reject a stale confirmation even before a refresh arrives

- **WHEN** 弹窗打开后，外部编辑器或后台写入了目标的新修订，作者在界面收到更新前确认删除
- **THEN** 新修订不会被删除，应用提示变化并刷新，不自动按新修订重试；换到另一文档后原确认也不能删除新目标

#### Scenario: Report partial failure during reference cleanup

- **WHEN** 已确认的删除在部分引用变更提交后失败，目标文件仍存在
- **THEN** 应用报告部分结果，按实际磁盘内容刷新，仍显示存在的目标，不将失败当作删除完成

### Requirement: Confirm saving a newly blank whole-book outline

在源码或分屏中，作者通过保存按钮或 `Ctrl+S` 显式提交可保存的大纲草稿时，若已保存 Markdown 正文含非空白字符而草稿为空或只有空白，应用 SHALL 先确认「清空大纲」，说明将清空已保存内容、解除失效的情节点关联但不会删除章节正文。确认适用与手动删除相同的取消、防重和修订保护。应用 SHALL 只保存确认时匹配的草稿，保留大纲文件；MUST NOT 增加删除或清空大纲的独立入口。

#### Scenario: Cancel and undo a blank outline draft

- **WHEN** 作者将非空大纲全选删除或替换为若干空格和换行
- **THEN** 编辑过程中不弹窗；点击保存或按 `Ctrl+S` 才出现清空确认
- **AND** 取消后原文件和关联未变，空白草稿仍未保存，可通过撤销恢复文字

#### Scenario: Save a confirmed empty outline

- **WHEN** 作者确认保存已清空的大纲，且草稿及保存版本未变化，提交成功
- **THEN** 仍可打开该书的空白大纲，失效的情节点关联按原规则解除，已有关联章节的正文保留

#### Scenario: Do not prompt outside a nonblank-to-blank save

- **WHEN** 作者保存仍含非空白源码的大纲（包括仅剩 Markdown 注释）、修改原本就为空白的大纲、在纯预览按 `Ctrl+S` 或对冲突草稿尝试保存
- **THEN** 不出现清空确认，前两种沿用普通保存规则，预览和冲突状态均不提交正文

### Requirement: Adjust manuscript font size from the editor status row or wheel

作品简介、主体说明、伏笔说明、全书大纲和章节正文的源码、分屏及纯预览模式 SHALL 在正文上方状态行、字符数右侧提供显示 `Aa` 和当前百分比的入口，提示 `Ctrl + 滚轮`。常规宽度时点击 SHALL 在同一行向左展开减小、滑杆、增大、当前百分比及恢复默认操作，不遮挡正文或改变正文视口边界。空间不足时 SHALL 使用锚定入口且完整可见的紧凑临时面板，优先向上展开，正文上不得常驻浮层。控件 SHALL 支持键盘和当前语言的无障碍名称，读屏软件 SHALL 能读出滑杆当前值。

缩放比例 SHALL 默认为 100%，范围为 80% 至 200%（含边界），每档 5 个百分点。拖动滑杆实时生效，增减按钮和滑杆方向键逐档调整，重置恢复 100%。点击外部或按 `Esc` SHALL 收起并保留当前比例，不因指针暂时离开而收起。

指针在可见源码或预览正文上时，单独按住 `Ctrl` 向上或向下滚轮 SHALL 分别放大或缩小，无需先聚焦。该手势 SHALL 同步更新并短暂强调比例读数，不自动展开滑杆，也不同时滚动页面或正文。普通滚轮及正文外的滚轮输入 MUST NOT 调整字号。

#### Scenario: Expand inline and adjust with mouse or keyboard

- **WHEN** 作者在宽窗口打开字号控件，拖动至 120%，点击增大一次并按 `Esc`
- **THEN** 拖动时正文实时缩放，拖出轨道仍可继续操作；收起后显示 `Aa 125%` 且焦点回到入口，状态行高度和正文边界未变化
- **AND** 再用键盘展开、调小一档并重置后回到 100%，点击正文收起并保留 100%

#### Scenario: Reach the control in a narrow preview

- **WHEN** 作者在 760 × 540 的窗口打开 AI 侧栏，在纯预览下用中文或英文界面展开字号控件，状态行不足以容纳滑杆
- **THEN** 紧凑面板的全部操作在窗口内可达，不产生根页面滚动条，收起后正文无遮挡，状态、字符数和模式按钮仍可用

#### Scenario: Adjust either pane without scrolling adjacent regions

- **WHEN** 作者未聚焦编辑器，在分屏预览侧按住 `Ctrl` 向上滚动一档，再在源码侧向下滚动一档
- **THEN** 两栏一起从 100% 变为 105% 再回到 100%，读数同步，滑杆保持收起，目录与 AI 侧栏位置不变
- **AND** 到达 80% 或 200% 后继续向外调整不越界、不转为滚动；松开 `Ctrl` 可正常滚动正文，在目录或 AI 侧栏使用同一组合也不改变稿件字号

### Requirement: Retain one local manuscript scale and preserve reading context

五类文档及所有作品 SHALL 共享同一个本机字号比例，切换模式、临时窄屏回退、返回书库及重启后恢复。字号记录缺失或无效时 SHALL 使用 100%，不重置其他有效布局偏好；本机偏好不可写时，当前窗口仍能调整。

字号变化 SHALL 按逻辑源码位置保持正在阅读的段落，原在文末时保持文末；分屏在重新折行后仍按同一源码位置双向联动。仅调整字号 MUST NOT 改变正文、磁盘修订、最近编辑时间、草稿保存状态、源码光标与选区、撤销重做历史、生成预览的只读状态或审阅范围。

#### Scenario: Use the same scale across books and modes

- **WHEN** 作者将作品甲的章节调至 130%，依次打开简介、主体说明、伏笔说明和大纲，切换模式，缩窄再恢复分屏，随后打开作品乙并重启应用
- **THEN** 各次显示均使用 130%，恢复分屏后两侧比例一致，模式和侧栏偏好不因调整字号变化

#### Scenario: Keep the current paragraph after reflow

- **WHEN** 作者在含长折行段落的文档中滚到中段，从任一侧连续调节字号，随后滚至文末再次缩放
- **THEN** 重排稳定后原先的逻辑段落仍在相应视口中，分屏两侧对应同一段落且仍可双向跟随；从文末调节后仍停留在文末

#### Scenario: Adjust the display without editing the manuscript

- **WHEN** 作者在有选区和未保存修改的源码中调整字号，或在待审改动和只读生成预览中调整字号
- **THEN** 原选区、草稿、撤销和重做仍可用，审阅标记仍对应原改动，生成预览保持只读；没有由缩放产生的正文写入、保存状态或编辑时间变化

## MODIFIED Requirements

### Requirement: Chapter list and Markdown body editor

用户 SHALL 能在章节列表新建、查找、打开、改名和排序章节，并在明确确认后硬删除所选章节。选中章节 SHALL 直接进入章节正文的 Markdown 工作区。作者 SHALL 能在源码和分屏模式中直接编辑并显式保存正文，无需在修订、定稿或名为「章节正文」的独立表单中操作。切换章节或页面 SHALL 在当前应用生命周期内保留未保存的正文缓冲。

#### Scenario: Persist chapter text, name and order

- **WHEN** 用户新建两章，编辑正文并保存，按标题片段查找，改名并调换顺序，再重新打开作品
- **THEN** 列表保留修改后的标题和顺序，选中的章节仍有原 Markdown 正文，章节身份不因改名或排序改变

#### Scenario: Switch away with unsaved text

- **WHEN** 用户输入正文但未保存，查看另一资产或返回书库后再回到原章
- **THEN** 编辑器保留未保存文本，磁盘未把未保存输入当作已提交正文

#### Scenario: Delete the selected chapter

- **WHEN** 作者从目录选中一章，发起删除并明确确认
- **THEN** 一次确认同时涵盖目录项和正文；提交成功后章节文件实际移除，列表和选中状态更新，不因编辑器曾打开该章而自动重建
